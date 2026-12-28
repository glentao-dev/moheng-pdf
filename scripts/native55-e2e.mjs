// 墨衡 5.5 · 真实原生窗口回归：页面设置（页码/页眉页脚/水印/背景/逆序穿插/裁剪/大小/插入文件）、
// 阅读台打字 / 标亮 / 编辑对象，以及保存中心「另存为 OFD」→ 再打开 OFD。
// Usage: node native55-e2e.mjs --port 9355 --pdf <sample.pdf> --outDir <dir> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9355'), pdf = opt('pdf'), outDir = opt('outDir');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native55-e2e-report.json'));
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
async function setVal(selector, value, eventName = 'change') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)},{bubbles:true})); return 'ok';})()`); }
async function setChecked(selector, checked = true) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.checked=${checked ? 'true' : 'false'}; el.dispatchEvent(new Event('change',{bubbles:true})); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function waitFile(file, timeout = 40000) { const end = Date.now() + timeout; while (Date.now() < end) { if (fs.existsSync(file) && fs.statSync(file).size > 16) return true; await sleep(200); } throw new Error('File not produced: ' + file); }
async function mouseClick(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); }
async function pagePoint(fx, fy, sel = '#pageSurface') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width*${fx}, y:r.top+r.height*${fy}};})()`); }
async function apiJson(expr) { return JSON.parse(await ev(`(async()=>JSON.stringify(await ${expr}))()`)); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('open_sample_and_check_v55_ribbon', async () => {
  await waitFor(`window.MohShell && window.MohPageSetup && state.health && !state.busy`, 30000);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,700)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && state.tab === 'read' && !state.busy`, 40000);
  const info = JSON.parse(await ev(`JSON.stringify({version:state.versionTag,doc:state.doc.title,pages:state.doc.page_count,tabs:document.querySelectorAll('.doc-tab').length,buttons:['type-text-start','highlight-start','object-edit-start','page-setup-open'].map(a=>!!document.querySelector('#ribbon [data-action="'+a+'"]')),float:!!document.querySelector('#psFloat')})`));
  if (info.version !== '5.6.0') throw new Error('version mismatch ' + info.version);
  if (!info.buttons.every(Boolean)) throw new Error('missing ribbon buttons ' + JSON.stringify(info.buttons));
  await shot('v55-native-read-ribbon');
  return info;
});

await step('page_setup_modal_has_all_tabs', async () => {
  await click('#ribbon [data-action="page-setup-open"][data-section="numbers"]');
  await waitFor(`document.querySelector('.page-setup-modal') && document.querySelector('#psNumbers')`, 12000);
  const tabs = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.ps-nav-btn')].map(b=>b.innerText.trim()))`));
  if (tabs.length !== 8) throw new Error('expected 8 tabs: ' + JSON.stringify(tabs));
  await shot('v55-native-page-setup-numbers');
  return { tabs };
});

await step('page_numbers_chinese_format', async () => {
  await setVal('#psNumStyle', 'chinese'); await setVal('#psNumTpl', 'cn_total'); await setVal('#psNumStart', '1', 'input');
  const fmt = await ev(`document.querySelector('#psNumFmt').value`);
  if (!fmt.includes('{total}')) throw new Error('template did not update format: ' + fmt);
  await ev(`document.querySelector('#psNumbers').requestSubmit(); true`);
  await waitFor(`state.doc && state.doc.dirty && (state.doc.last_action||'').includes('添加页码') && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1').then(r=>r.pages[0].text)`);
  if (!text.includes('共 四 页')) throw new Error('page number text missing: ' + text.slice(-120));
  await shot('v55-native-page-numbers-applied');
  return { last: await ev('state.doc.last_action') };
});

await step('header_footer_fields', async () => {
  await click('[data-ps-tab="header"]'); await waitFor(`document.querySelector('#psHfForm')`);
  await setVal('#psHdrLeft', '{title}', 'input'); await setChecked('#psHdrLine', true); await setVal('#psFtrCenter', '第 {page} 页', 'input');
  await ev(`document.querySelector('#psHfForm').requestSubmit(); true`);
  await waitFor(`(state.doc.last_action||'').includes('页眉页脚') && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=2').then(r=>r.pages[0].text)`);
  if (!text.includes('第 2 页')) throw new Error('footer text missing');
  await shot('v55-native-header-footer');
  return { last: await ev('state.doc.last_action') };
});

await step('watermark_add_and_remove', async () => {
  await click('[data-ps-tab="watermark"]'); await waitFor(`document.querySelector('#psWmForm')`);
  await setVal('#psWmText', '内部资料', 'input'); await setVal('#psWmOpacity', '20', 'input');
  await ev(`document.querySelector('#psWmForm').requestSubmit(); true`);
  await waitFor(`(state.doc.last_action||'').includes('添加文字水印') && !state.busy`, 20000);
  await sleep(500);
  const list1 = await apiJson(`api('/api/docs/'+state.doc.id+'/watermarks')`);
  if (!list1.watermarks || list1.watermarks.length !== 1) throw new Error('watermark record missing: ' + JSON.stringify(list1));
  await shot('v55-native-watermark');
  await waitFor(`document.querySelector('#psWmRemove')`, 8000);
  await click('#psWmRemove');
  await waitFor(`(state.doc.last_action||'').includes('移除') && !state.busy`, 20000);
  await sleep(400);
  const list2 = await apiJson(`api('/api/docs/'+state.doc.id+'/watermarks')`);
  if ((list2.watermarks || []).length !== 0) throw new Error('watermark not removed: ' + JSON.stringify(list2));
  return { added: 1, afterRemove: 0, last: await ev('state.doc.last_action') };
});

await step('background_gradient', async () => {
  await click('[data-ps-tab="background"]'); await waitFor(`document.querySelector('#psBgForm')`);
  await setVal('#psBgKind', 'gradient'); await setVal('#psBgColor', '#FBEFD8', 'input'); await setVal('#psBgColor2', '#FFFFFF', 'input'); await setVal('#psBgAngle', '90', 'input');
  await ev(`document.querySelector('#psBgForm').requestSubmit(); true`);
  await waitFor(`(state.doc.last_action||'').includes('渐变背景') && !state.busy`, 20000);
  return { last: await ev('state.doc.last_action') };
});

await step('reverse_and_interleave', async () => {
  await click('[data-ps-tab="order"]'); await waitFor(`document.querySelector('#psOrderPages')`);
  await click('#psOrdReverse');
  await waitFor(`(state.doc.last_action||'').includes('逆页序') && !state.busy`, 20000);
  await waitFor(`document.querySelector('#psOrdInterleave')`, 8000);
  const before = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1').then(r=>r.pages[0].text.slice(0,40))`);
  await click('#psOrdInterleave');
  await waitFor(`(state.doc.last_action||'').includes('穿插') && !state.busy`, 20000);
  const after = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1').then(r=>r.pages[0].text.slice(0,40))`);
  await shot('v55-native-order');
  return { before, after };
});

await step('crop_cropbox_apply_and_reset', async () => {
  await click('[data-ps-tab="crop"]'); await waitFor(`document.querySelector('#psCropForm')`);
  await setVal('#psCropTop', '10', 'input'); await setVal('#psCropBottom', '10', 'input'); await setVal('#psCropLeft', '10', 'input'); await setVal('#psCropRight', '10', 'input');
  await ev(`document.querySelector('#psCropForm').requestSubmit(); true`);
  await waitFor(`(state.doc.last_action||'').includes('裁剪') && !state.busy`, 20000);
  const cropped = await ev(`state.doc.pages[0].width`);
  await waitFor(`document.querySelector('#psCropReset')`, 8000);
  await click('#psCropReset');
  await waitFor(`(state.doc.last_action||'').includes('重置') && !state.busy`, 20000);
  const restored = await ev(`state.doc.pages[0].width`);
  if (!(cropped < restored - 20)) throw new Error(`crop ineffective: ${cropped} → ${restored}`);
  return { croppedWidth: cropped, restoredWidth: restored };
});

await step('resize_pages_to_a5', async () => {
  await click('[data-ps-tab="size"]'); await waitFor(`document.querySelector('#psSizeForm')`);
  await setVal('#psSizeSel', 'A5'); await ev(`document.querySelector('#psSizeForm').requestSubmit(); true`);
  await waitFor(`(state.doc.last_action||'').includes('调整页面大小') && !state.busy`, 20000);
  const w = await ev(`state.doc.pages[0].width`);
  if (Math.abs(w - 419.53) > 1.5) throw new Error('unexpected A5 width ' + w);
  await shot('v55-native-resize-a5');
  return { width: w };
});

await step('insert_pdf_file_via_panel', async () => {
  await click('[data-ps-tab="insert"]'); await waitFor(`document.querySelector('#psInsFiles')`);
  const docNode = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector: '#psInsFiles' });
  await send('DOM.setFileInputFiles', { files: [pdf], nodeId: q.nodeId });
  const n = await ev(`document.querySelector('#psInsFiles').files.length`);
  if (n !== 1) throw new Error('file input not set: ' + n);
  await ev(`document.querySelector('#psInsForm').requestSubmit(); true`);
  await waitFor(`state.doc && state.doc.page_count === 8 && !state.busy`, 60000);
  const last = await ev('state.doc.last_action');
  await ev(`closeModal(); true`);
  return { page_count: 8, last };
});

await step('typing_mode_writes_styled_text', async () => {
  await click('#ribbon [data-action="type-text-start"]');
  await waitFor(`document.querySelector('#psFloat') && !document.querySelector('#psFloat').hidden && document.querySelector('#psTypeText')`, 12000);
  // 页面为 fit 宽度时高于窗口，落点要选在可视区域且避开底部浮动工具条
  const pt = await pagePoint(0.24, 0.27);
  await mouseClick(pt.x, pt.y);
  await waitFor(`document.querySelector('.ps-type-marker')`, 6000);
  await ev(`(()=>{const el=document.querySelector('#psTypeText'); el.value='打字测试：黑体 18 加粗'; el.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#psTypeFont').value='hei'; document.querySelector('#psTypeBold').checked=true; return true;})()`);
  await shot('v55-native-typing');
  await click('#psTypeSubmit');
  await waitFor(`state.doc && state.doc.last_action === '在页面上叠加文字' && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1').then(r=>r.pages[0].text)`);
  if (!text.includes('打字测试：黑体 18 加粗')) throw new Error('typing text missing');
  return { last: await ev('state.doc.last_action') };
});

await step('highlight_mode_drag', async () => {
  await click('#ribbon [data-action="highlight-start"]');
  await waitFor(`document.querySelector('#psFloat') && !document.querySelector('#psFloat').hidden && document.querySelector('#psHlStyle')`, 12000);
  const p1 = await pagePoint(0.12, 0.30), p2 = await pagePoint(0.62, 0.335);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p1.x, y: p1.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p1.x, y: p1.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p2.x, y: p2.y, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p2.x, y: p2.y, button: 'left', buttons: 0, clickCount: 1 });
  await waitFor(`(state.doc.last_action||'').includes('标亮') && !state.busy`, 20000);
  await shot('v55-native-highlight');
  await click('#psHlExit');
  await waitFor(`!state.hlMode`, 5000);
  return { last: await ev('state.doc.last_action') };
});

await step('object_mode_inline_text_edit', async () => {
  await click('#ribbon [data-action="object-edit-start"]');
  await waitFor(`state.objMode && document.querySelectorAll('.ps-obj-box').length > 0`, 15000);
  const n = await ev(`document.querySelectorAll('.ps-obj-box').length`);
  await shot('v55-native-objects');
  // 点击一个文本块对象 → 打开就地编辑浮层（不是模态框），文本框里应带有原文字
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('.ps-obj-box')].find(x=>x.textContent.includes('文本块')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (clicked !== 'ok') throw new Error('no text-block object box found');
  await waitFor(`document.querySelector('#psInlineEditor') && document.querySelector('#psIeText')`, 8000);
  const orig = await ev(`document.querySelector('#psIeText').value`);
  if (!orig || !orig.trim()) throw new Error('inline editor textarea is empty');
  await ev(`(()=>{const ta=document.querySelector('#psIeText'); ta.value='就地编辑：对象框内直接改字\\n第二行'; ta.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#psIeFont').value='hei'; document.querySelector('#psIeBold').checked=true; document.querySelector('#psIeUnderline').checked=true; document.querySelector('#psIeFont').dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
  await shot('v55-native-inline-text-editor');
  await click('#psIeApply');
  await waitFor(`state.doc && state.doc.last_action === '编辑文本块内容' && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1').then(r=>r.pages[0].text)`);
  if (!text.includes('就地编辑：对象框内直接改字')) throw new Error('inline edited text missing');
  await shot('v55-native-inline-text-applied');
  await ev(`MohPageSetup.exitEditModes(); true`);
  return { objectsDetected: n, originalChars: orig.length, last: await ev('state.doc.last_action') };
});

let ofdPath = '';
await step('save_center_export_ofd', async () => {
  ofdPath = path.join(outDir, 'native55-export.ofd');
  await click('.topbar [data-action="open-save-center"]');
  await waitFor(`document.querySelector('.save-center-modal') && document.querySelector('#saveCenterFormat')`, 10000);
  const formats = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#saveCenterFormat option')].map(o=>o.value))`));
  if (!formats.includes('ofd')) throw new Error('ofd format missing in save center: ' + JSON.stringify(formats));
  await setVal('#saveCenterFormat', 'ofd'); await setVal('#saveCenterTarget', ofdPath, 'input');
  await shot('v55-native-save-center-ofd');
  await click('#saveCenterExport');
  await waitFile(ofdPath, 60000);
  const head = fs.readFileSync(ofdPath).subarray(0, 2).toString('latin1');
  if (head !== 'PK') throw new Error('exported OFD is not a zip package');
  return { bytes: fs.statSync(ofdPath).size, formats };
});

await step('reopen_exported_ofd', async () => {
  await waitFor(`!document.querySelector('.save-center-modal')`, 8000);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([ofdPath])}); await new Promise(r=>setTimeout(r,700)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('.ofd') && state.doc.page_count === 8 && !state.busy`, 60000);
  const info = JSON.parse(await ev(`JSON.stringify({title:state.doc.title,pages:state.doc.page_count,tab:state.tab})`));
  await shot('v55-native-reopened-ofd');
  return info;
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close();
process.exit(passed === steps.length ? 0 : 1);
