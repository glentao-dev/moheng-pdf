// 墨衡 6.1 · 真实原生窗口回归：系统语言默认、偏好设置切换、CAD编辑实操、DXF/DWG/PDF导出、批量出图。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9373'), dwg = opt('dwg');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native61-e2e-report.json'));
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
async function waitFor(expression, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(120); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
async function mouseAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
}
async function worldClient(wx, wy) {
  return JSON.parse(await ev(`(()=>{const cv=document.querySelector('#cadCanvas'),r=cv.getBoundingClientRect(),v=MohCAD._state.view;return JSON.stringify({x:r.left+(${Number(wx)})*v.scale+v.ox,y:r.top+v.oy-(${Number(wy)})*v.scale});})()`));
}
async function clickWorld(wx, wy) { const p = await worldClient(wx, wy); if (p.x < 0 || p.y < 0) throw new Error('world point offscreen: ' + JSON.stringify(p)); await mouseAt(p.x, p.y); }
async function clickSelector(sel) { const ok = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`); if (!ok) throw new Error('missing selector: ' + sel); await sleep(220); }
async function clickTool(tool) { await clickSelector(`[data-cad-tool="${tool}"]`); }
async function sceneInfo() { return JSON.parse(await ev(`JSON.stringify((()=>{const s=MohCAD._state.scene; return {id:s.document.id,title:s.document.title,total:s.entity_total,counts:s.counts,rev:s.document.revision,layers:s.layers.map(l=>l.name),selected:[...MohCAD._state.selected],doc:MohCAD._state.doc};})())`)); }

await step('boot_v61_auto_system_locale_en', async () => {
  await waitFor(`window.MohCAD && state.health && state.versionTag === '6.1.0' && !state.busy`, 30000);
  const st = JSON.parse(await ev(`JSON.stringify({v:state.versionTag, pref:MohI18n.preference, lang:MohI18n.lang, sys:MohI18n.systemLocale, health:state.health.version, cad:state.health.capabilities.cad, langs:MohI18n.LANGUAGE_OPTIONS.map(x=>x[0]), titlebar:[...document.querySelectorAll('#langSelect option')].map(o=>o.value)})`));
  if (st.pref !== 'auto' || st.lang !== 'en-US' || st.sys !== 'en-US') throw new Error('system locale default failed: ' + JSON.stringify(st));
  if (!st.cad || !st.langs.includes('auto') || st.langs.length !== 5) throw new Error('language/CAD capability missing: ' + JSON.stringify(st));
  return st;
});

await step('preferences_language_switch_and_auto_restore', async () => {
  await ev(`switchTab('file'); true`); await sleep(500);
  await ev(`(async()=>{await MohFileCenter.goto('prefs'); return true;})()`); await sleep(350);
  await clickSelector('[data-fc-prefcat="about"]');
  await waitFor(`document.querySelector('#prefLang')`, 8000);
  const before = JSON.parse(await ev(`JSON.stringify({lang:MohI18n.lang, pref:MohI18n.preference, val:document.querySelector('#prefLang').value})`));
  await ev(`(()=>{const s=document.querySelector('#prefLang'); s.value='ja-JP'; s.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#fcPrefsSave').click(); return true;})()`);
  await waitFor(`MohI18n.lang === 'ja-JP' && MohI18n.preference === 'ja-JP'`, 10000);
  const savedJa = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/settings')))()`));
  if (savedJa.settings.language !== 'ja-JP') throw new Error('ja-JP not persisted');
  await sleep(350);
  await ev(`(()=>{const s=document.querySelector('#prefLang'); s.value='auto'; s.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#fcPrefsSave').click(); return true;})()`);
  await waitFor(`MohI18n.preference === 'auto' && MohI18n.lang === 'en-US'`, 10000);
  const savedAuto = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/settings')))()`));
  if (savedAuto.settings.language !== 'auto' || savedAuto.resolved_language !== 'en-US') throw new Error('auto not persisted: ' + JSON.stringify(savedAuto));
  await shot('v61-native-language-settings');
  return { before, savedJa: savedJa.settings.language, restored: savedAuto.settings.language + ' → ' + savedAuto.resolved_language };
});

await step('cad_open_dwg_and_ui_ready', async () => {
  await ev(`switchTab('cad'); true`); await waitFor(`document.querySelectorAll('#view-cad .cad-tool').length === 12`, 12000);
  await ev(`(async()=>{await MohCAD.openPath(${JSON.stringify(dwg)}); return true;})()`);
  await waitFor(`MohCAD._state.scene && MohCAD._state.doc && MohCAD._state.doc.title === 'sample.dwg' && !state.busy`, 30000);
  await sleep(500);
  const info = await sceneInfo();
  if (info.total < 10 || !info.layers.includes('A-墙') || !info.layers.includes('A-文字')) throw new Error('DWG design not imported/decoded: ' + JSON.stringify(info));
  const ui = JSON.parse(await ev(`JSON.stringify({canvas:[document.querySelector('#cadCanvas').width,document.querySelector('#cadCanvas').height], tools:[...document.querySelectorAll('#view-cad .cad-tool')].map(b=>b.innerText.trim()), title:MohI18n.lang==='en-US' ? document.querySelector('#contextTitle').innerText : ''})`));
  if (ui.canvas[0] < 500 || ui.tools.length !== 12) throw new Error('CAD UI invalid: ' + JSON.stringify(ui));
  await shot('v61-native-cad-dwg');
  return { entityTotal: info.total, counts: info.counts, layers: info.layers.length, tools: ui.tools.length, canvas: ui.canvas };
});

await step('cad_new_drawing_and_draw_architecture_entities_with_mouse', async () => {
  await clickSelector('#view-cad [data-cad-act="new"]');
  await waitFor(`document.querySelector('#cadNewForm #cadNewTitle')`, 5000);
  await ev(`(()=>{document.querySelector('#cadNewTitle').value='E2E CAD 6.1'; document.querySelector('#cadNewForm').requestSubmit(); return true;})()`);
  await waitFor(`MohCAD._state.doc && MohCAD._state.doc.title.includes('E2E CAD 6.1') && MohCAD._state.scene.entity_total === 0`, 15000);
  await sleep(450);
  await clickTool('wall'); await clickWorld(-350, -180); await clickWorld(350, -180);
  await waitFor(`MohCAD._state.scene.entity_total >= 2`, 8000);
  await clickTool('door'); await clickWorld(-250, -180); await clickWorld(-120, -180);
  await waitFor(`MohCAD._state.scene.entity_total >= 4`, 8000);
  await clickTool('window'); await clickWorld(100, -180); await clickWorld(280, -180);
  await waitFor(`MohCAD._state.scene.entity_total >= 9`, 8000);
  await clickTool('column'); await clickWorld(0, 170);
  await waitFor(`MohCAD._state.scene.entity_total >= 10`, 8000);
  await clickTool('text');
  await ev(`(()=>{const set=(k,v)=>{const el=document.querySelector('[data-cad-opt="'+k+'"]'); if(!el) return false; el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true;}; return JSON.stringify({text:set('textContent','MOHENG CAD 6.1'),height:set('textHeight',45)});})()`);
  await clickWorld(0, 140);
  await waitFor(`(MohCAD._state.scene.counts.TEXT||0) >= 1`, 8000);
  await clickTool('dimension'); await clickWorld(-300, 170); await clickWorld(300, 170); await clickWorld(0, 260);
  await waitFor(`(MohCAD._state.scene.counts.DIMENSION||0) >= 1`, 8000);
  const info = await sceneInfo();
  const expect = { LWPOLYLINE: 3, LINE: 6, ARC: 1, TEXT: 1, DIMENSION: 1 };
  for (const [k, n] of Object.entries(expect)) if ((info.counts[k] || 0) < n) throw new Error(`missing drawn ${k}: ${JSON.stringify(info.counts)}`);
  await shot('v61-native-cad-architecture-drawn');
  return { total: info.total, counts: info.counts, rev: info.rev };
});

await step('cad_select_edit_text_transform_undo_redo_layer', async () => {
  await clickTool('select');
  await clickWorld(330, 165); // text MOHENG CAD 6.1, insert(0,140), height 45（避开尺寸线）
  await waitFor(`MohCAD._state.selected.size === 1 && Boolean(document.querySelector('#cadPropApply'))`, 8000);
  const selInfo = JSON.parse(await ev(`JSON.stringify((()=>{const id=[...MohCAD._state.selected][0], e=MohCAD._state.scene.entities.find(x=>x.id===id); return {id,type:e.type,layer:e.layer,label:e.label};})())`));
  if (selInfo.type !== 'TEXT') throw new Error('did not select TEXT: ' + JSON.stringify(selInfo));
  await ev(`(()=>{const t=document.querySelector('#cadPtext'); t.value='EDITED CAD 6.1'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#cadPropApply').click(); return true;})()`);
  await waitFor(`MohCAD._state.scene.entities.some(e=>e.type==='TEXT' && e.label.includes('EDITED CAD 6.1'))`, 10000);
  const rev0 = (await sceneInfo()).rev;
  await ev(`(()=>{document.querySelector('#cadXfDx').value='70'; document.querySelector('#cadXfDy').value='25'; document.querySelector('[data-cad-xf="move"]').click(); return true;})()`);
  await waitFor(`MohCAD._state.doc.revision > ${rev0}`, 10000);
  const moved = JSON.parse(await ev(`JSON.stringify((()=>{const e=MohCAD._state.scene.entities.find(x=>x.type==='TEXT'); return e.props;})())`));
  if (Math.abs(moved.insert[0] - 70) > 1e-4 || Math.abs(moved.insert[1] - 165) > 1e-4) throw new Error('move transform wrong: ' + JSON.stringify(moved));
  await clickSelector('#view-cad [data-cad-act="undo"]');
  await sleep(500);
  const undone = JSON.parse(await ev(`JSON.stringify((()=>{const e=MohCAD._state.scene.entities.find(x=>x.type==='TEXT'); return e.props;})())`));
  if (Math.abs(undone.insert[0]) > 1e-4) throw new Error('undo did not restore text position: ' + JSON.stringify(undone));
  await clickSelector('#view-cad [data-cad-act="redo"]');
  await sleep(500);
  const redone = JSON.parse(await ev(`JSON.stringify((()=>{const e=MohCAD._state.scene.entities.find(x=>x.type==='TEXT'); return e.props;})())`));
  if (Math.abs(redone.insert[0] - 70) > 1e-4) throw new Error('redo failed: ' + JSON.stringify(redone));
  await clickSelector('#cadLayerAdd');
  await waitFor(`document.querySelector('#cadLayerForm #cadLayerName')`, 5000);
  await ev(`(()=>{document.querySelector('#cadLayerName').value='E2E-LAYER'; document.querySelector('#cadLayerColor').value='#cc5533'; document.querySelector('#cadLayerForm').requestSubmit(); return true;})()`);
  await waitFor(`MohCAD._state.scene.layers.some(l=>l.name==='E2E-LAYER')`, 8000);
  await clickTool('line'); await clickWorld(-300, 240); await clickWorld(-120, 240);
  await waitFor(`MohCAD._state.scene.entities.some(e=>e.type==='LINE' && e.layer==='E2E-LAYER')`, 8000);
  const eye = await ev(`(()=>{const b=document.querySelector('[data-cad-layer-eye="E2E-LAYER"]'); if(!b) return false; b.click(); return true;})()`);
  if (!eye) throw new Error('eye toggle missing');
  await waitFor(`MohCAD._state.scene.layers.find(l=>l.name==='E2E-LAYER').visible === false`, 8000);
  await ev(`document.querySelector('[data-cad-layer-eye="E2E-LAYER"]').click(); true`);
  await waitFor(`MohCAD._state.scene.layers.find(l=>l.name==='E2E-LAYER').visible === true`, 8000);
  await shot('v61-native-cad-edited');
  return { selected: selInfo, movedTo: moved.insert, undoneTo: undone.insert, redoneTo: redone.insert };
});

await step('cad_export_dxf_dwg_pdf', async () => {
  const info = await sceneInfo(); const did = info.id;
  const exports = [];
  for (const fmt of ['dxf', 'dwg', 'pdf']) {
    const res = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/cad/docs/${did}/export',{method:'POST',body:{format:'${fmt}'}})))()`));
    if (!res.ok || !res.output || !fs.existsSync(res.output)) throw new Error('export failed ' + fmt + ': ' + JSON.stringify(res));
    exports.push({ fmt, bytes: res.bytes, output: res.output });
  }
  const reopen = JSON.parse(await ev(`(async()=>{const r=await api('/api/cad/open',{method:'POST',body:{path:${JSON.stringify(exports[1].output)}}}); return JSON.stringify({entities:r.document.entity_total,counts:r.document.counts,title:r.document.document.title});})()`));
  if (reopen.entities < 10) throw new Error('exported DWG reopen failed: ' + JSON.stringify(reopen));
  return { exports: exports.map(x => x.fmt + ':' + x.bytes), dwgReopen: reopen.entities };
});

await step('cad_batch_plot_ui_and_print_merge', async () => {
  await ev(`(async()=>{await MohCAD.openBatch(); return true;})()`);
  await waitFor(`document.querySelector('#cadBatchRoot #cadBatchAddCurrent') && !document.querySelector('#cadBatchAddCurrent').disabled`, 10000);
  const before = await sceneInfo();
  await clickSelector('#cadBatchAddCurrent');
  await waitFor(`MohCAD._state.batch.inputs.length >= 1`, 5000);
  await ev(`(()=>{const p=document.querySelector('#cadBatchPaper'); p.value='A4'; p.dispatchEvent(new Event('change',{bubbles:true})); const l=document.querySelector('#cadBatchLayouts'); l.value='model'; l.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
  await clickSelector('#cadBatchRun');
  await waitFor(`MohCAD._state.batch.result && MohCAD._state.batch.result.succeeded >= 1`, 30000);
  const res = JSON.parse(await ev(`JSON.stringify(MohCAD._state.batch.result)`));
  if (res.failed !== 0 || !res.merged || !fs.existsSync(res.merged)) throw new Error('CAD batch plot failed: ' + JSON.stringify(res).slice(0, 400));
  await shot('v61-native-cad-batch-plot');
  const openBtn = await ev(`Boolean(document.querySelector('#cadBatchOpenPdf'))`);
  await ev(`closeModal(); true`);
  return { job: res.job_id, succeeded: res.succeeded, pages: res.results.map(r => r.pages), merged: res.merged, openPrintButton: openBtn, sourceDoc: before.title };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
