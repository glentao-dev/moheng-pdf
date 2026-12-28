// 墨衡 6.3 · 真实原生窗口：2D→3D预览/glTF导出、照片/视频输入、手机点击测量→DXF+3D、建筑CLI识图/比对。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9380'), photo = opt('photo'), video = opt('video');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native63-e2e-report.json'));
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
async function waitFor(expression, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(110); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
async function mouseAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(170);
}
async function setFileInput(selector, file) {
  const docNode = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector });
  if (!q || !q.nodeId) throw new Error('file input not found: ' + selector);
  await send('DOM.setFileInputFiles', { files: [file], nodeId: q.nodeId });
}
async function clickSel(sel) { const ok = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`); if (!ok) throw new Error('missing selector: ' + sel); await sleep(220); }

await step('boot_v63_and_prepare_2d_building_model', async () => {
  await waitFor(`window.MohCAD && state.health && state.versionTag === '6.3.0' && !state.busy`, 30000);
  await ev(`switchTab('cad'); true`); await waitFor(`document.querySelectorAll('#view-cad .cad-tool').length === 12`, 12000);
  const res = JSON.parse(await ev(`(async()=>{
    const r=await api('/api/cad/new',{method:'POST',body:{title:'6.3 三维体量演示'}}); const did=r.document.document.id;
    const shapes=[
      {kind:'rect',x1:0,y1:0,x2:6000,y2:200,layer:'A-WALL'},
      {kind:'rect',x1:0,y1:3800,x2:6000,y2:4000,layer:'A-WALL'},
      {kind:'rect',x1:0,y1:200,x2:200,y2:3800,layer:'A-WALL'},
      {kind:'rect',x1:5800,y1:200,x2:6000,y2:3800,layer:'A-WALL'},
      {kind:'column',position:[400,400],width:450,depth:450,layer:'A-COLS'},
      {kind:'rect',x1:200,y1:200,x2:5800,y2:3800,layer:'A-SLAB'},
      {kind:'rect',x1:0,y1:0,x2:6000,y2:4000,layer:'A-FOOTPRINT'},
      {kind:'rect',x1:0,y1:0,x2:6000,y2:4000,layer:'A-ROOF'}
    ]; for(const s of shapes) await api('/api/cad/docs/'+did+'/entity',{method:'POST',body:s});
    const scene=await api('/api/cad/docs/'+did+'/scene'); MohCAD.applyScene(scene,{fit:true}); await new Promise(r=>setTimeout(r,300)); return JSON.stringify({id:did,total:scene.entity_total,layers:scene.layers.length});
  })()`));
  return res;
});

await step('2d_to_3d_viewer_and_gltf_export', async () => {
  await clickSel('#view-cad [data-cad-act="model3d"]');
  await waitFor(`document.querySelector('#cad3dCanvas') && MohCAD._state.model3d.data && MohCAD._state.model3d.data.meshes.length > 0`, 20000);
  const stats = JSON.parse(await ev(`JSON.stringify(MohCAD._state.model3d.data.stats)`));
  if (stats.triangles < 30 || !stats.walls) throw new Error('3d stats invalid: ' + JSON.stringify(stats));
  await sleep(350); await shot('v63-native-3d-viewer');
  await clickSel('[data-export3d="gltf"]');
  await waitFor(`document.querySelector('#cad3dExportMsg') && document.querySelector('#cad3dExportMsg').innerText.includes('.gltf')`, 15000);
  const msg = await ev(`document.querySelector('#cad3dExportMsg').innerText`);
  const m = msg.match(/[A-Za-z]:\\[^\n\r]+?\.gltf/); if (!m || !fs.existsSync(m[0])) throw new Error('gltf export missing: ' + msg);
  const bytes = fs.statSync(m[0]).size;
  await ev(`closeModal(); true`); await sleep(250);
  return { meshes: stats.meshes, triangles: stats.triangles, walls: stats.walls, bbox: stats.bbox, gltf: m[0], gltfBytes: bytes };
});

await step('photo_and_video_real_file_input_to_cad', async () => {
  await setFileInput('#cadPhotoInput', photo);
  await waitFor(`MohCAD._state.doc && MohCAD._state.doc.title.includes('照片描图') && MohCAD._state.scene.entity_total > 0 && !state.busy`, 30000);
  const photoInfo = JSON.parse(await ev(`JSON.stringify({title:MohCAD._state.doc.title,total:MohCAD._state.scene.entity_total,layers:MohCAD._state.scene.layers.map(l=>l.name).filter(n=>n.includes('AI-')||n==='A-FOOTPRINT')})`));
  if (photoInfo.total < 4 || !photoInfo.layers.includes('A-FOOTPRINT')) throw new Error('photo trace invalid: ' + JSON.stringify(photoInfo));
  await shot('v63-native-photo-trace');
  await setFileInput('#cadVideoInput', video);
  await waitFor(`MohCAD._state.doc && MohCAD._state.doc.title.includes('视频描图') && MohCAD._state.scene.entity_total > 10 && !state.busy`, 45000);
  const videoInfo = JSON.parse(await ev(`JSON.stringify({title:MohCAD._state.doc.title,total:MohCAD._state.scene.entity_total,vidLayers:MohCAD._state.scene.layers.map(l=>l.name).filter(n=>n.startsWith('AI-VID')).length,hasFootprint:MohCAD._state.scene.layers.some(l=>l.name==='A-FOOTPRINT')})`));
  if (videoInfo.vidLayers < 2 || !videoInfo.hasFootprint) throw new Error('video trace invalid: ' + JSON.stringify(videoInfo));
  await shot('v63-native-video-trace');
  return { photo: photoInfo, video: videoInfo };
});

await step('mobile_tap_measurement_ui_to_dxf_and_3d', async () => {
  await ev(`MohCAD.openMeasureModal(); true`);
  await waitFor(`document.querySelector('#cadMeasureCanvas')`, 8000); await sleep(350);
  const rect = JSON.parse(await ev(`JSON.stringify((()=>{const r=document.querySelector('#cadMeasureCanvas').getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height};})())`));
  const pts = [[150, 100], [750, 100], [750, 450], [150, 450]];
  for (const [px, py] of pts) { await mouseAt(rect.x + px / 900 * rect.w, rect.y + py / 520 * rect.h); }
  await waitFor(`MohCAD._state.measure.points.length === 4`, 6000);
  await ev(`(()=>{const k=document.querySelector('#cadMeasureKnown'); k.value='6000'; k.dispatchEvent(new Event('input',{bubbles:true})); const h=document.querySelector('#cadMeasureHeight'); h.value='3000'; h.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`);
  await shot('v63-native-field-measure');
  await clickSel('#cadMeasureRun3d');
  await waitFor(`MohCAD._state.doc && MohCAD._state.doc.title.includes('现场测量') && document.querySelector('#cad3dCanvas') && MohCAD._state.model3d.data && MohCAD._state.model3d.data.meshes.length > 0`, 30000);
  const info = JSON.parse(await ev(`JSON.stringify({title:MohCAD._state.doc.title,total:MohCAD._state.scene.entity_total,layers:MohCAD._state.scene.layers.map(l=>l.name),model:MohCAD._state.model3d.data.stats})`));
  if (!info.layers.includes('A-FOOTPRINT') || !info.model.massing) throw new Error('measure 3d invalid: ' + JSON.stringify(info));
  await sleep(350); await shot('v63-native-measure-3d');
  await ev(`closeModal(); true`); await sleep(250);
  return { title: info.title, entities: info.total, massing: info.model.massing, triangles: info.model.triangles, bbox: info.model.bbox };
});

await step('building_cli_takeoff_compare_ui', async () => {
  await ev(`(async()=>{await MohCAD.openPath(${JSON.stringify(opt('dwg', ''))}); return true;})()`);
  await waitFor(`MohCAD._state.doc && MohCAD._state.doc.title === 'sample.dwg' && !state.busy`, 30000);
  await ev(`MohCAD.openJzPanel(); true`);
  await waitFor(`document.querySelector('#cadJzTakeoff')`, 8000);
  await clickSel('#cadJzTakeoff');
  await waitFor(`MohCAD._state.cli.takeoff && MohCAD._state.cli.takeoff.summary`, 30000);
  const take = JSON.parse(await ev(`JSON.stringify(MohCAD._state.cli.takeoff)`));
  if (take.summary.entityCount !== 19 || !fs.existsSync(take.report_path)) throw new Error('takeoff invalid: ' + JSON.stringify(take).slice(0, 400));
  await shot('v63-native-cli-takeoff');
  const other = await ev(`(()=>{const s=document.querySelector('#cadJzOtherSel'); if(!s) return ''; const o=[...s.options].find(x=>x.value); if(!o) return ''; s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true})); return o.value;})()`);
  if (!other) throw new Error('no other CAD document available for compare');
  await clickSel('#cadJzCompare');
  await waitFor(`MohCAD._state.cli.compare && MohCAD._state.cli.compare.summary`, 30000);
  const cmp = JSON.parse(await ev(`JSON.stringify(MohCAD._state.cli.compare)`));
  if (!fs.existsSync(cmp.report_md) || !cmp.summary.boq.available) throw new Error('compare invalid: ' + JSON.stringify(cmp).slice(0, 500));
  await shot('v63-native-cli-compare');
  await ev(`closeModal(); true`);
  return { takeoff: { entities: take.summary.entityCount, layers: take.summary.layerCount, lengthM: take.summary.totalLengthM, areaM2: take.summary.totalClosedAreaM2 }, compare: { other, added: cmp.summary.geometry.added_entities, removed: cmp.summary.geometry.removed_entities, lengthDelta: cmp.summary.boq.delta.totalLengthM, report: cmp.report_md } };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
