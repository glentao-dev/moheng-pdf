// End-to-end smoke test against the real WebView2 window via DevTools protocol.
// Prerequisites: native app launched with MOHPDF_WEBVIEW_DEBUG_PORT=9333.
// Usage: node native-e2e.mjs --port 9333 --sample <stage app/samples/sample.pdf> --export <target txt> --shots <dir> --report <json>
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function opt(name, fallback = '') { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : fallback; }
const port = opt('port', process.env.MOHPDF_WEBVIEW_DEBUG_PORT || '9333');
const samplePath = opt('sample');
const exportPath = opt('export');
const shotsDir = opt('shots', path.resolve('.shots'));
const reportPath = opt('report', path.resolve('.build', 'native-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(path.dirname(reportPath), { recursive: true });

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
if (!target) throw new Error('No native WebView2 page target found: ' + JSON.stringify(targets));
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', ev => {
  let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
});
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails)));
  return r.result?.value;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expression, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await ev(`Boolean(${expression})`)) return true; } catch {}
    await sleep(160);
  }
  throw new Error('Timeout waiting for: ' + expression);
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p;
}
const steps = [];
async function step(name, fn) {
  const item = { name, ok: false }; const t0 = Date.now();
  try { item.result = await fn(); item.ok = true; }
  catch (err) { item.error = String(err && err.stack || err); }
  item.ms = Date.now() - t0; steps.push(item);
  console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok && item.result !== undefined ? ' ' + JSON.stringify(item.result) : item.ok ? '' : ' :: ' + item.error));
}

await step('native_shell_ready', async () => {
  await waitFor(`window.MohShell && state.health && !state.busy`, 20000);
  return await ev(`JSON.stringify({native:!!(window.chrome&&window.chrome.webview),version:state.versionTag,title:document.title,engine:state.health.capabilities.desktop_window,windowButtons:getComputedStyle(document.querySelector('.dt-window-buttons')).display})`);
});

await step('open_pdf_from_native_path', async () => {
  if (samplePath) await ev(`window.MohShell.openPaths([${JSON.stringify(samplePath)}])`);
  else await ev(`window.MohShell.openPaths([state.docs.find(d=>d.title==='sample.pdf').title])`);
  await waitFor(`state.doc && state.doc.title === 'sample.pdf' && !state.busy`, 45000);
  await waitFor(`state.layout && state.layout.has_text === true`, 15000);
  return await ev(`JSON.stringify({title:state.doc.title,pages:state.doc.page_count,version:state.doc.current_version,spans:state.layout.spans.filter(s=>s.text.trim()).length})`);
});

await step('page_navigation_and_fit', async () => {
  await ev(`document.querySelector('[data-action="next-page"]').click()`);
  await waitFor(`state.page === 1`);
  const page2 = await ev(`JSON.stringify({page:state.page+1,input:document.querySelector('#pageInput').value,src:document.querySelector('#pageSurface .page-img').getAttribute('src')})`);
  await ev(`document.querySelector('[data-action="prev-page"]').click()`);
  await waitFor(`state.page === 0`);
  const fit = await ev(`JSON.stringify({scrollWidth:document.querySelector('#pageScroll').clientWidth,contentWidth:document.querySelector('#pageScroll').scrollWidth,pageWidth:Math.round(document.querySelector('#pageSurface').getBoundingClientRect().width)})`);
  const fitInfo = JSON.parse(fit); if (fitInfo.contentWidth > fitInfo.scrollWidth + 1) throw new Error('Fit-to-width still overflows horizontally: ' + fit);
  return { page2: JSON.parse(page2), fit: JSON.parse(fit) };
});

await step('copy_page_text_to_clipboard', async () => {
  await ev(`document.querySelector('#toastRoot').innerHTML=''`);
  await ev(`document.querySelector('#ribbon [data-action="copy-page"]').click()`);
  await waitFor(`document.querySelector('#toastRoot') && document.querySelector('#toastRoot').innerText.trim().length > 0`, 12000);
  return await ev(`document.querySelector('#toastRoot').innerText.trim().split('\\n')[0]`);
});

await step('pages_overlay_text_edit_and_save_version', async () => {
  await ev(`switchTab('pages')`); await waitFor(`document.querySelector('#editSurface')`);
  await ev(`document.querySelector('#ribbon [data-action="start-add-text"]').click()`); await waitFor(`state.posMode`);
  await ev(`(()=>{const s=document.querySelector('#editSurface'); const r=s.getBoundingClientRect(); s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+r.width*0.12,clientY:r.top+r.height*0.17,pointerId:1,button:0}));})()`);
  await waitFor(`state.textPos && state.textPos.page === state.page`);
  await ev(`(()=>{const ta=document.querySelector('#addTextInput'); ta.value='墨衡五版测试'; ta.dispatchEvent(new Event('input',{bubbles:true})); const sz=document.querySelector('#addSizeInput'); sz.value='24'; sz.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const before = JSON.parse(await ev(`JSON.stringify({version:state.doc.current_version,count:state.doc.versions.length,canUndo:state.doc.can_undo})`));
  await ev(`document.querySelector('#editInspector [data-action="submit-add-text"]').click()`);
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === true`, 25000);
  const edited = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,last:state.doc.last_action,canUndo:state.doc.can_undo,pages:state.doc.page_count})`));
  await shot('native-pages-edited');
  await ev(`switchTab('read')`); await waitFor(`state.doc && state.doc.dirty && !state.busy`);
  await ev(`document.querySelector('#ribbon [data-action="save-quick"]').click()`);
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === false && state.doc.current_version > ${before.version}`, 25000);
  const saved = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,version:state.doc.current_version,count:state.doc.versions.length,canUndo:state.doc.can_undo})`));
  await ev(`document.querySelector('#ribbon [data-action="undo"]').click()`);
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === true`, 20000);
  const undone = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,version:state.doc.current_version,count:state.doc.versions.length,canUndo:state.doc.can_undo})`));
  return { before, edited, saved, undone };
});

await step('convert_pdf_text_export_to_disk', async () => {
  await ev(`switchTab('convert')`); await waitFor(`document.querySelector('#exportTarget')`);
  await ev(`(()=>{state.export.format='txt'; state.export.pages='1'; state.export.target=${JSON.stringify(exportPath)}; state.export.result=null; state.export.error=''; renderConvertView();})()`);
  await waitFor(`document.querySelector('#exportTarget') && document.querySelector('#exportTarget').value === ${JSON.stringify(exportPath)}`);
  await ev(`document.querySelector('#ribbon [data-action="export-run"]').click()`);
  await waitFor(`state.busy === 0 && (state.export.result || state.export.error)`, 30000);
  const result = JSON.parse(await ev(`JSON.stringify({result:state.export.result,error:state.export.error})`));
  if (result.error) throw new Error('UI export error: ' + result.error);
  const text = fs.readFileSync(exportPath, 'utf8');
  if (!/MOHPDF|墨衡/.test(text)) throw new Error('Exported text missing expected document content');
  return { bytes: fs.statSync(exportPath).size, firstLine: text.split(/\r?\n/)[0] };
});

let mergedId = '';
await step('merge_two_pages_via_ui', async () => {
  await ev(`switchTab('merge')`); await waitFor(`document.querySelector('#view-merge .merge-grid')`);
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(()=>{const m=state.merge; m.title='界面回归合并'; m.activeId=${JSON.stringify(pdfId)}; m.picked=new Set([0,1]); m.selected=new Set(); m.items=[]; renderMergeView();})()`);
  await waitFor(`document.querySelectorAll('#pickGrid .lib-thumb').length >= 2`);
  await ev(`document.querySelector('#view-merge [data-action="merge-add-picked"]').click()`);
  await waitFor(`state.merge.items.length === 2`);
  await ev(`document.querySelector('#view-merge .seq-footer [data-action="merge-generate"]').click()`);
  await waitFor(`!state.busy && state.tab === 'read' && state.doc && state.doc.title === '界面回归合并'`, 40000);
  mergedId = await ev(`state.doc.id`);
  return JSON.parse(await ev(`JSON.stringify({id:state.doc.id,title:state.doc.title,pages:state.doc.page_count,version:state.doc.current_version})`));
});

await step('compare_versions_via_ui', async () => {
  await ev(`switchTab('compare')`); await waitFor(`document.querySelector('#compareOld')`);
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(()=>{state.compare.oldId=${JSON.stringify(pdfId)}; state.compare.newId=${JSON.stringify(mergedId)}; state.compare.result=null; state.compare.error=''; renderCompareView();})()`);
  await waitFor(`document.querySelector('#view-compare [data-action="compare-run"]') && !document.querySelector('#view-compare [data-action="compare-run"]').disabled`);
  await ev(`document.querySelector('#view-compare [data-action="compare-run"]').click()`);
  await waitFor(`!state.busy && state.compare.result || state.compare.error`, 45000);
  const out = JSON.parse(await ev(`JSON.stringify({error:state.compare.error,summary:state.compare.result&&state.compare.result.summary,keys:state.compare.result&&Object.keys(state.compare.result),annotated:!!(state.compare.result&&state.compare.result.annotated_doc)})`));
  if (out.error) throw new Error('UI compare error: ' + out.error);
  return out;
});

await step('command_palette_filter_and_execute', async () => {
  await ev(`(async()=>{window.MohShell.setFocus(false); if(document.body.classList.contains('panels-collapsed')) window.MohShell.togglePanels(); switchTab('read'); await new Promise(r=>setTimeout(r,180)); return true;})()`);
  await ev(`document.querySelector('#dtCommand').click()`); await waitFor(`!document.querySelector('#cmdOverlay').hidden`);
  const total = await ev(`document.querySelectorAll('.cmd-item').length`);
  await ev(`(()=>{const i=document.querySelector('#cmdInput'); i.value='OCR'; i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const filtered = await ev(`JSON.stringify(Array.from(document.querySelectorAll('.cmd-item b')).map(e=>e.textContent))`);
  await shot('native-command-palette');
  await ev(`(()=>{const i=document.querySelector('#cmdInput'); i.value='格式转换'; i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await ev(`document.querySelector('.cmd-item').click()`);
  await waitFor(`state.tab === 'convert' && document.querySelector('#cmdOverlay').hidden`);
  return { total, filtered: JSON.parse(filtered), nowTab: await ev(`state.tab`) };
});

await step('focus_mode_and_panel_toggle', async () => {
  await ev(`switchTab('read')`); await waitFor(`state.doc && !state.busy`);
  await ev(`window.MohShell.setFocus(true)`); await waitFor(`document.body.classList.contains('focus-reading')`);
  await sleep(450);
  const focus = JSON.parse(await ev(`JSON.stringify({rail:getComputedStyle(document.querySelector('.rail')).display,status:getComputedStyle(document.querySelector('.statusbar')).display,pageWidth:Math.round(document.querySelector('#pageSurface').getBoundingClientRect().width),viewport:document.querySelector('#pageScroll').clientWidth})`));
  await shot('native-focus-mode');
  await ev(`window.MohShell.setFocus(false)`); await waitFor(`!document.body.classList.contains('focus-reading')`);
  await ev(`window.MohShell.togglePanels()`); await waitFor(`document.body.classList.contains('panels-collapsed')`);
  const panels = await ev(`getComputedStyle(document.querySelector('#pageSidebar')).display`);
  await ev(`window.MohShell.togglePanels()`);
  return { focus, collapsedSidebarDisplay: panels };
});

await step('translation_drawer_and_print_modal', async () => {
  await ev(`document.querySelector('.tr-top-btn').click()`); await waitFor(`document.querySelector('#trDrawer') && document.querySelector('#trDrawer').classList.contains('open')`);
  const tr = await ev(`JSON.stringify({open:document.querySelector('#trDrawer').classList.contains('open'),title:document.querySelector('#trDrawer h2')?.textContent||''})`);
  await ev(`document.querySelector('#trRoot [data-tr="close"]').click()`); await waitFor(`!document.querySelector('#trDrawer').classList.contains('open')`);
  await ev(`document.querySelector('.top-actions [data-action="open-print"]').click()`); await waitFor(`document.querySelector('#modalRoot .modal-card')`);
  const modal = await ev(`document.querySelector('#modalRoot .modal-card h2')?.textContent||''`);
  await ev(`document.querySelector('#modalRoot [data-action="modal-close"]').click()`); await waitFor(`!document.querySelector('#modalRoot .modal-card')`);
  return { translation: JSON.parse(tr), printModalTitle: modal };
});

await step('native_maximize_restore_message', async () => {
  await ev(`document.querySelector('[data-shell-action="maximize"]').click()`);
  await waitFor(`document.body.classList.contains('is-maximized')`, 5000);
  const max = await ev(`JSON.stringify({max:document.body.classList.contains('is-maximized'),w:innerWidth,h:innerHeight})`);
  await ev(`document.querySelector('[data-shell-action="maximize"]').click()`);
  await waitFor(`!document.body.classList.contains('is-maximized')`, 5000);
  const rest = await ev(`JSON.stringify({max:document.body.classList.contains('is-maximized'),w:innerWidth,h:innerHeight})`);
  return { max: JSON.parse(max), restored: JSON.parse(rest) };
});

await step('reload_to_populated_home', async () => {
  await send('Page.reload', { ignoreCache: false });
  await waitFor(`window.MohShell && document.querySelector('.home') && state.health && !state.busy`, 20000);
  const info = JSON.parse(await ev(`JSON.stringify({docs:state.docs.length,cards:document.querySelectorAll('.home-doc').length,homeTitle:document.querySelector('.home-hero h1').innerText.replace(/\\n/g,' / '),rail:document.querySelectorAll('.rail .top-tab').length,native:window.MohShell.native})`));
  await shot('native-home-populated');
  return info;
});

const failed = steps.filter(s => !s.ok);
const report = { time: new Date().toISOString(), target: { title: target.title, url: target.url }, passed: steps.length - failed.length, total: steps.length, failed: failed.length, steps };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', reportPath, 'PASSED', report.passed + '/' + report.total);
ws.close();
process.exit(failed.length ? 4 : 0);
