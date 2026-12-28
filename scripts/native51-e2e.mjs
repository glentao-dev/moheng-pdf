// 墨衡 5.1 · 真实原生窗口端到端回归（WebView2 DevTools protocol）
// 覆盖：真实 PDF/MOBI 文件投放与路由、地址记忆/恢复/地址簿、原核心编辑/转换/合并/对比、
//      独立编辑审校模块（253 规则、安全修订、报告）、本地模型真实调用、远程 OpenAI 兼容模拟接口、窗口控制。
// Usage: node native51-e2e.mjs --port 9336 --pdf <sample.pdf> --mobi <real.mobi> --export <txt> --shots <dir> --report <json>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const port = opt('port', '9336');
const pdfPath = opt('pdf');
const mobiPath = opt('mobi');
const exportPath = opt('export');
const shotsDir = opt('shots', path.resolve('.shots'));
const reportPath = opt('report', path.resolve('.build', 'native51-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
if (!pdfPath || !mobiPath) throw new Error('--pdf and --mobi are required');

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
if (!target) throw new Error('No native WebView2 page target: ' + JSON.stringify(targets));
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0; const pending = new Map();
ws.addEventListener('message', ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails))); return r.result?.value; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expression, timeout = 45000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(150); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function click(selector) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.click(); return 'ok';})()`); }
async function setVal(selector, value, eventName = 'input') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)},{bubbles:true})); return 'ok';})()`); }
async function dropFile(filePath, x = 760, y = 480) {
  const data = { items: [{ mimeType: 'application/octet-stream', data: '', title: filePath, baseURL: '' }], files: [filePath], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) { const r = await send('Input.dispatchDragEvent', { type, x, y, data }); if (r.error) throw new Error('drag error: ' + JSON.stringify(r.error)); await sleep(type === 'drop' ? 60 : 120); }
}
async function reloadPage() { await send('Page.reload', { ignoreCache: false }); await sleep(650); await waitFor(`window.MohShell && state.health && !state.busy && window.MohEditorial && window.MohExt`, 25000); }
const steps = []; let mockServer = null;
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok && item.result !== undefined ? ' ' + JSON.stringify(item.result) : item.ok ? '' : ' :: ' + item.error)); }
async function closeModalIfAny() { await ev(`(()=>{const m=document.querySelector('#modalRoot [data-action="modal-close"]'); if(m) m.click(); return true;})()`); }

await step('native_v51_shell_ready', async () => {
  await waitFor(`window.MohShell && state.health && !state.busy && window.MohEditorial && window.MohIngest`, 25000);
  return JSON.parse(await ev(`JSON.stringify({native:window.MohShell.native,version:state.versionTag,engine:state.health.capabilities.desktop_window,tabs:document.querySelectorAll('.rail .top-tab').length,editorial:!!window.MohEditorial,ingest:!!window.MohIngest})`));
});

await step('drop_real_pdf_on_bookshelf_routes_to_reader', async () => {
  await ev(`switchTab('ebooks'); document.querySelector('#toastRoot').innerHTML=''; true`);
  await sleep(450);
  await dropFile(pdfPath, 800, 520);
  await waitFor(`state.tab === 'read' && state.doc && state.doc.title === 'sample.pdf' && !state.busy`, 20000);
  await waitFor(`state.layout && state.layout.has_text === true`, 12000);
  const r = JSON.parse(await ev(`JSON.stringify({tab:state.tab,doc:state.doc.title,pages:state.doc.page_count,spans:state.layout.spans.filter(s=>s.text.trim()).length,active:Array.from(document.querySelectorAll('.view.active')).map(v=>v.id)})`));
  if (r.active.join(',') !== 'view-read') throw new Error('Multiple or wrong active views: ' + JSON.stringify(r.active));
  return r;
});

await step('drop_real_mobi_from_reader_opens_ebook_directly', async () => {
  await dropFile(mobiPath, 800, 500);
  await waitFor(`state.tab === 'ebooks' && MohExt._state.book && MohExt._state.chapter && MohExt._state.chapter.text && MohExt._state.chapter.text.length > 0 && !state.busy`, 35000);
  const r = JSON.parse(await ev(`JSON.stringify({tab:state.tab,book:MohExt._state.book.title,chapters:MohExt._state.book.chapters.length,loadedChars:MohExt._state.chapter.text.length,active:Array.from(document.querySelectorAll('.view.active')).map(v=>v.id),titlebar:document.querySelector('#dtDocTitle').textContent,format:MohExt._state.book.format})`));
  if (!r.book || r.chapters < 2 || r.loadedChars < 50) throw new Error('MOBI did not open into reader: ' + JSON.stringify(r));
  if (r.active.join(',') !== 'view-ebooks') throw new Error('Wrong active views: ' + JSON.stringify(r.active));
  return r;
});

let rememberedEbook = '';
await step('session_remembers_last_ebook_address_and_chapter', async () => {
  await sleep(2400);
  const saved = JSON.parse(await ev(`api('/api/reading-state/desktop%3Alast-session').then(r=>JSON.stringify(r.state||{}))`));
  if (saved.kind !== 'ebook' || !saved.ebookId) throw new Error('Session not persisted: ' + JSON.stringify(saved));
  rememberedEbook = saved.ebookId;
  return { kind: saved.kind, ebookId: saved.ebookId, chapter: saved.chapter, title: saved.title };
});

await step('reload_restores_ebook_reader_from_remembered_address', async () => {
  await reloadPage();
  await waitFor(`state.tab === 'ebooks' && MohExt._state.book && MohExt._state.book.id === ${JSON.stringify(rememberedEbook)} && MohExt._state.chapter && MohExt._state.chapter.text && MohExt._state.chapter.text.length > 0`, 25000);
  return JSON.parse(await ev(`JSON.stringify({tab:state.tab,book:MohExt._state.book.title,chapter:MohExt._state.chapter.title,index:MohExt._state.index,titlebar:document.querySelector('#dtDocTitle').textContent})`));
});

await step('home_and_address_book_show_remembered_locations', async () => {
  await ev(`MohShell.goHome(); true`);
  await waitFor(`document.querySelector('.home') && !state.doc && document.querySelectorAll('.home-doc').length >= 1`, 12000);
  await click('[data-shell-action="addresses"]');
  await waitFor(`document.querySelector('#modalRoot .modal-card') && document.querySelectorAll('.addr-row').length >= 1`, 8000);
  const r = JSON.parse(await ev(`JSON.stringify({title:document.querySelector('#modalRoot h2').textContent,rows:document.querySelectorAll('.addr-row').length,items:Array.from(document.querySelectorAll('.addr-row')).slice(0,4).map(x=>x.innerText.replace(/\\n+/g,' | ').slice(0,180)),homeCards:document.querySelectorAll('.home-doc').length})`));
  if (!r.items.some(x => x.includes('sample.pdf'))) throw new Error('Address book missing sample.pdf: ' + JSON.stringify(r));
  await shot('v51-native-address-book');
  await closeModalIfAny();
  return r;
});

await step('reopen_pdf_navigation_fit_and_copy', async () => {
  await ev(`MohShell.openPaths([${JSON.stringify(pdfPath)}])`);
  await waitFor(`state.doc && state.doc.title === 'sample.pdf' && !state.busy && state.layout && state.layout.has_text`, 20000);
  await click('[data-action="next-page"]'); await waitFor(`state.page === 1`);
  const p2 = JSON.parse(await ev(`JSON.stringify({page:state.page+1,input:document.querySelector('#pageInput').value,src:document.querySelector('#pageSurface .page-img').getAttribute('src')})`));
  await click('[data-action="prev-page"]'); await waitFor(`state.page === 0`);
  const fit = JSON.parse(await ev(`JSON.stringify({scrollWidth:document.querySelector('#pageScroll').clientWidth,contentWidth:document.querySelector('#pageScroll').scrollWidth,pageWidth:Math.round(document.querySelector('#pageSurface').getBoundingClientRect().width)})`));
  if (fit.contentWidth > fit.scrollWidth + 1) throw new Error('Fit-to-width overflow: ' + JSON.stringify(fit));
  await ev(`document.querySelector('#toastRoot').innerHTML=''; true`);
  await click('#ribbon [data-action="copy-page"]');
  await waitFor(`document.querySelector('#toastRoot').innerText.trim().length > 0`, 10000);
  const copy = await ev(`document.querySelector('#toastRoot').innerText.trim().split('\\n')[0]`);
  return { page2: p2, fit, copy };
});

await step('pages_overlay_text_edit_save_version_undo', async () => {
  await ev(`switchTab('pages'); true`); await waitFor(`document.querySelector('#editSurface')`);
  await click('#ribbon [data-action="start-add-text"]'); await waitFor(`state.posMode`);
  await ev(`(()=>{const s=document.querySelector('#editSurface'),r=s.getBoundingClientRect(); s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+r.width*.12,clientY:r.top+r.height*.17,pointerId:1,button:0})); return true;})()`);
  await waitFor(`state.textPos && state.textPos.page === state.page`);
  await ev(`(()=>{const ta=document.querySelector('#addTextInput'); ta.value='墨衡五版一测试'; ta.dispatchEvent(new Event('input',{bubbles:true})); const sz=document.querySelector('#addSizeInput'); sz.value='24'; sz.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`);
  const before = JSON.parse(await ev(`JSON.stringify({version:state.doc.current_version,count:state.doc.versions.length})`));
  await click('#editInspector [data-action="submit-add-text"]');
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === true`, 20000);
  const edited = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,last:state.doc.last_action,canUndo:state.doc.can_undo,pages:state.doc.page_count})`));
  await ev(`switchTab('read'); true`); await waitFor(`state.doc && state.doc.dirty && !state.busy`);
  await click('#ribbon [data-action="save-quick"]');
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === false && state.doc.current_version > ${before.version}`, 20000);
  const saved = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,version:state.doc.current_version,count:state.doc.versions.length,canUndo:state.doc.can_undo})`));
  await click('#ribbon [data-action="undo"]');
  await waitFor(`state.busy === 0 && state.doc && state.doc.dirty === true`, 15000);
  const undone = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,version:state.doc.current_version,canUndo:state.doc.can_undo})`));
  return { before, edited, saved, undone };
});

await step('convert_text_export_to_disk', async () => {
  await ev(`switchTab('convert'); true`); await waitFor(`document.querySelector('#exportTarget')`);
  await ev(`(()=>{state.export.format='txt'; state.export.pages='1'; state.export.target=${JSON.stringify(exportPath)}; state.export.result=null; state.export.error=''; renderConvertView(); return true;})()`);
  await waitFor(`document.querySelector('#exportTarget') && document.querySelector('#exportTarget').value === ${JSON.stringify(exportPath)}`);
  await click('#ribbon [data-action="export-run"]');
  await waitFor(`state.busy === 0 && (state.export.result || state.export.error)`, 25000);
  const r = JSON.parse(await ev(`JSON.stringify({result:state.export.result,error:state.export.error})`));
  if (r.error) throw new Error('UI export error: ' + r.error);
  const text = fs.readFileSync(exportPath, 'utf8'); if (!/MOHPDF|墨衡/.test(text)) throw new Error('Export missing content');
  return { bytes: fs.statSync(exportPath).size, firstLine: text.split(/\r?\n/)[0] };
});

let mergedId = '';
await step('merge_two_pages_via_ui', async () => {
  await ev(`switchTab('merge'); true`); await waitFor(`document.querySelector('#view-merge .merge-grid')`);
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(()=>{const m=state.merge; m.title='五版回归合并'; m.activeId=${JSON.stringify(pdfId)}; m.picked=new Set([0,1]); m.selected=new Set(); m.items=[]; renderMergeView(); return true;})()`);
  await waitFor(`document.querySelectorAll('#pickGrid .lib-thumb').length >= 2`);
  await click('#view-merge [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 2`);
  await click('#view-merge .seq-footer [data-action="merge-generate"]');
  await waitFor(`!state.busy && state.tab === 'read' && state.doc && state.doc.title === '五版回归合并'`, 30000);
  mergedId = await ev(`state.doc.id`);
  return JSON.parse(await ev(`JSON.stringify({id:state.doc.id,title:state.doc.title,pages:state.doc.page_count,version:state.doc.current_version})`));
});

await step('compare_versions_via_ui', async () => {
  await ev(`switchTab('compare'); true`); await waitFor(`document.querySelector('#compareOld')`);
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(()=>{state.compare.oldId=${JSON.stringify(pdfId)}; state.compare.newId=${JSON.stringify(mergedId)}; state.compare.result=null; state.compare.error=''; renderCompareView(); return true;})()`);
  await waitFor(`document.querySelector('#view-compare [data-action="compare-run"]') && !document.querySelector('#view-compare [data-action="compare-run"]').disabled`);
  await click('#view-compare [data-action="compare-run"]');
  await waitFor(`(!state.busy && state.compare.result) || state.compare.error`, 35000);
  const out = JSON.parse(await ev(`JSON.stringify({error:state.compare.error,summary:state.compare.result&&state.compare.result.summary,annotated:!!(state.compare.result&&state.compare.result.annotated_doc)})`));
  if (out.error) throw new Error(out.error);
  return out;
});

await step('editorial_review_current_pdf_and_pasted_text', async () => {
  // Select sample.pdf again and review its text with the embedded tpl rule engine.
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(async()=>{await openDocById(${JSON.stringify(pdfId)}); switchTab('editorial'); if(window.MohEditorial) MohEditorial.setMode('review'); return true;})()`);
  await sleep(500);
  // Force doc source and wait for the auto review of the current PDF.
  await click('[data-ed="source"][data-source="doc"]');
  await waitFor(`MohEditorial._state.review && MohEditorial._state.review.source_kind === 'pdf' && !MohEditorial._state.loading`, 20000);
  const pdfReview = JSON.parse(await ev(`JSON.stringify({kind:MohEditorial._state.review.source_kind,title:MohEditorial._state.review.title,issues:MohEditorial._state.review.issues,rules:MohEditorial._state.review.rule_count,runtime:MohEditorial._state.review.rule_runtime})`));
  // Switch to pasted text and verify the stale-request guard.
  await click('[data-ed="source"][data-source="text"]'); await sleep(150);
  const sampleText = '按装完成后，我们进行讨论图象识别，数量20kg,测试.其它问题……等。\n\n文献 1 的结论很重要。\n';
  await setVal('#edSourceText', sampleText); await click('[data-ed="run-review"]');
  await waitFor(`MohEditorial._state.review && MohEditorial._state.review.source_kind === 'text' && !MohEditorial._state.loading`, 12000);
  const textReview = JSON.parse(await ev(`JSON.stringify({kind:MohEditorial._state.review.source_kind,issues:MohEditorial._state.review.issues,byLevel:MohEditorial._state.review.by_level,ids:Array.from(new Set(MohEditorial._state.review.rows.map(x=>x.id))),rows:document.querySelectorAll('.ed-issue').length})`));
  for (const id of ['T001', 'M001', 'U04', 'P10']) if (!textReview.ids.includes(id)) throw new Error('Expected rule missing: ' + id + ' in ' + JSON.stringify(textReview.ids));
  if (textReview.ids.includes('P03')) throw new Error('Valid Chinese ellipsis was wrongly flagged');
  await shot('v51-native-editorial');
  // Safe revision
  await click('[data-ed="fix"]'); await waitFor(`document.querySelector('#modalRoot .modal-card') && MohEditorial._state.lastFix`, 12000);
  const fixed = JSON.parse(await ev(`JSON.stringify({title:document.querySelector('#modalRoot h2').textContent,applied:MohEditorial._state.lastFix.applied,hasInstall:MohEditorial._state.lastFix.fixed_text.includes('安装'),hasImage:MohEditorial._state.lastFix.fixed_text.includes('图像'),hasUnit:MohEditorial._state.lastFix.fixed_text.includes('20 kg'),after:MohEditorial._state.lastFix.after})`));
  if (!fixed.hasInstall || !fixed.hasImage || !fixed.hasUnit) throw new Error('Safe fix output wrong: ' + JSON.stringify(fixed));
  await closeModalIfAny();
  // Report
  await click('[data-ed="save-report"]'); await waitFor(`MohEditorial._state.lastReport && MohEditorial._state.lastReport.endsWith('.md')`, 12000);
  const report = await ev(`MohEditorial._state.lastReport`);
  if (!fs.existsSync(report) || !fs.readFileSync(report, 'utf8').includes('审校报告')) throw new Error('Report file missing or invalid: ' + report);
  // Full catalog in UI
  await click('[data-ed="show-rules"]'); await waitFor(`document.querySelectorAll('.ed-rule-row').length === 253`, 10000);
  const catalog = JSON.parse(await ev(`JSON.stringify({title:document.querySelector('#modalRoot h2').textContent,rows:document.querySelectorAll('.ed-rule-row').length})`));
  await closeModalIfAny();
  return { pdfReview, textReview, fixed, report, catalog };
});

await step('ai_local_model_real_call', async () => {
  await ev(`MohEditorial.setMode('ai'); true`);
  await waitFor(`MohEditorial._state.aiLoaded && MohEditorial._state.aiScan && MohEditorial._state.aiScan.some(x=>x.online) && MohEditorial._state.aiDraft`, 20000);
  await ev(`(()=>{const d=MohEditorial._state.aiDraft; if(d.mode!=='local'){const b=document.querySelector('[data-ed="ai-mode"][data-mode="local"]'); if(b) b.click();} return d.mode;})()`);
  await sleep(500);
  const online = JSON.parse(await ev(`JSON.stringify(MohEditorial._state.aiScan.filter(x=>x.online).map(x=>({base:x.base_url,models:x.models.map(m=>m.id)})))`));
  await setVal('#aiInput', '随着人工智能进入出版流程，编辑工作的重心正在从重复校对转向判断、核实与创造。本文讨论规则引擎与语言模型如何各司其职。');
  await click('[data-ed="ai-task"][data-task="titles"]');
  await sleep(300);
  await click('[data-ed="ai-run"]');
  await waitFor(`!MohEditorial._state.aiRunning && (MohEditorial._state.aiOutput || MohEditorial._state.aiError)`, 260000);
  const out = JSON.parse(await ev(`JSON.stringify({error:MohEditorial._state.aiError,outLen:MohEditorial._state.aiOutput.length,head:MohEditorial._state.aiOutput.slice(0,180),meta:MohEditorial._state.aiMeta})`));
  if (out.error || out.outLen < 20 || !out.meta || out.meta.provider !== 'local') throw new Error('Local AI failed: ' + JSON.stringify(out));
  await sleep(500); await shot('v51-native-ai-local');
  return { online, outLen: out.outLen, head: out.head, model: out.meta.model, elapsed_ms: out.meta.elapsed_ms };
});

await step('ai_remote_openai_compatible_api_via_ui', async () => {
  let calls = 0;
  mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const sendJson = (code, obj) => { const raw = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw) }); res.end(raw); };
      if (req.url.endsWith('/models')) return sendJson(200, { object: 'list', data: [{ id: 'mock-remote' }] });
      if (req.url.endsWith('/chat/completions')) {
        calls++;
        let p = {}; try { p = JSON.parse(body); } catch {}
        if (req.headers.authorization !== 'Bearer sk-local-ui-test-1234') return sendJson(401, { error: { message: 'bad key' } });
        return sendJson(200, { model: p.model || 'mock-remote', choices: [{ message: { content: '远程模型回复：OpenAI 兼容 API 连接成功。' }, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 12 } });
      }
      sendJson(404, { error: 'not found' });
    });
  });
  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;
  try {
    await ev(`(()=>{const b=document.querySelector('[data-ed="ai-mode"][data-mode="remote"]'); if(b) b.click(); return true;})()`);
    await waitFor(`document.querySelector('#aiRemotePreset') && document.querySelector('#aiRemoteBase') && MohEditorial._state.aiDraft.mode === 'remote'`, 8000);
    const presetDefaults = JSON.parse(await ev(`JSON.stringify({preset:document.querySelector('#aiRemotePreset').value,base:document.querySelector('#aiRemoteBase').value,model:document.querySelector('#aiRemoteModel').value})`));
    if (!presetDefaults.base || !presetDefaults.model) throw new Error('Remote preset defaults not filled: ' + JSON.stringify(presetDefaults));
    await setVal('#aiRemotePreset', 'custom', 'change');
    await waitFor(`MohEditorial._state.aiDraft.remote.preset === 'custom'`);
    const base = `http://127.0.0.1:${mockPort}/v1`;
    await setVal('#aiRemoteBase', base); await setVal('#aiRemoteModel', 'mock-remote'); await setVal('#aiRemoteKey', 'sk-local-ui-test-1234');
    await click('[data-ed="ai-save"]'); await waitFor(`MohEditorial._state.aiStatus.settings.remote.has_key === true`, 8000);
    await click('[data-ed="ai-test"]'); await waitFor(`document.querySelector('.ed-test-msg.ok')`, 12000);
    const testMsg = await ev(`document.querySelector('.ed-test-msg.ok').innerText`);
    // Ensure output differs from previous local output, then run remote call.
    await ev(`MohEditorial._state.aiOutput=''; MohEditorial._state.aiMeta=null; true`);
    await click('[data-ed="ai-run"]');
    await waitFor(`!MohEditorial._state.aiRunning && (MohEditorial._state.aiOutput || MohEditorial._state.aiError)`, 20000);
    const out = JSON.parse(await ev(`JSON.stringify({error:MohEditorial._state.aiError,content:MohEditorial._state.aiOutput,provider:MohEditorial._state.aiMeta&&MohEditorial._state.aiMeta.provider,model:MohEditorial._state.aiMeta&&MohEditorial._state.aiMeta.model,base:MohEditorial._state.aiMeta&&MohEditorial._state.aiMeta.base_url,leak:document.body.innerText.includes('sk-local-ui-test-1234')})`));
    if (out.error || out.provider !== 'remote' || !out.content.includes('远程模型回复') || calls < 1) throw new Error('Remote UI call failed: ' + JSON.stringify(out));
    if (out.leak) throw new Error('API key leaked into page text');
    await shot('v51-native-ai-remote');
    const settingsSaved = await ev(`api('/api/ai/status').then(r=>r.settings.remote.api_key === undefined && r.settings.remote.has_key === true)`);
    return { presetDefaults, testMsg, remote: { provider: out.provider, model: out.model, base: out.base, content: out.content }, remote_calls: calls, key_hidden: settingsSaved && !out.leak };
  } finally { if (mockServer) { try { mockServer.closeAllConnections && mockServer.closeAllConnections(); } catch {} await new Promise(r => mockServer.close(r)); mockServer = null; } }
});

await step('native_maximize_restore_message', async () => {
  await click('[data-shell-action="maximize"]'); await waitFor(`document.body.classList.contains('is-maximized')`, 5000);
  const max = JSON.parse(await ev(`JSON.stringify({max:document.body.classList.contains('is-maximized'),w:innerWidth,h:innerHeight})`));
  await click('[data-shell-action="maximize"]'); await waitFor(`!document.body.classList.contains('is-maximized')`, 5000);
  const rest = JSON.parse(await ev(`JSON.stringify({max:document.body.classList.contains('is-maximized'),w:innerWidth,h:innerHeight})`));
  return { max, restored: rest };
});

await step('reload_restores_last_pdf_page', async () => {
  // Select sample.pdf, go to page 2, then reload and verify same document/page returns.
  const pdfId = await ev(`state.docs.find(d=>d.title==='sample.pdf').id`);
  await ev(`(async()=>{await openDocById(${JSON.stringify(pdfId)}); goToPage(1); return true;})()`);
  await waitFor(`state.doc && state.doc.title === 'sample.pdf' && state.page === 1 && state.tab === 'read'`);
  await sleep(2200);
  const saved = JSON.parse(await ev(`api('/api/reading-state/desktop%3Alast-session').then(r=>JSON.stringify(r.state||{}))`));
  if (saved.kind !== 'doc' || Number(saved.page) !== 1) throw new Error('PDF session not saved: ' + JSON.stringify(saved));
  await reloadPage();
  await waitFor(`state.tab === 'read' && state.doc && state.doc.title === 'sample.pdf' && state.page === 1 && !state.busy`, 25000);
  const restored = JSON.parse(await ev(`JSON.stringify({tab:state.tab,doc:state.doc.title,page:state.page+1,titlebar:document.querySelector('#dtDocTitle').textContent})`));
  await ev(`MohShell.goHome(); true`); await waitFor(`document.querySelector('.home')`, 8000); await sleep(350);
  await shot('v51-native-home-final');
  return { saved: { kind: saved.kind, page: saved.page, title: saved.title }, restored };
});

const failed = steps.filter(s => !s.ok);
const report = { time: new Date().toISOString(), version: '5.1.0', passed: steps.length - failed.length, total: steps.length, failed: failed.length, steps };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', reportPath, 'PASSED', report.passed + '/' + report.total);
ws.close();
process.exit(failed.length ? 4 : 0);
