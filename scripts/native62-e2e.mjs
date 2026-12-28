// 墨衡 6.2 · 真实原生窗口回归：CAD 深度工具箱（86 命令）、轴网布柱、双跑楼梯、房间标注、填充、场地。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9376');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native62-e2e-report.json'));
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

async function setToolSearch(term) {
  const ok = await ev(`(()=>{const i=document.querySelector('#cadToolSearch'); if(!i) return false; i.value=${JSON.stringify(term)}; i.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`);
  if (!ok) throw new Error('toolbox search missing'); await sleep(420);
}
async function runTool(tid) {
  await setToolSearch(tid);
  const clicked = await ev(`(()=>{const b=document.querySelector('[data-cad-tcmd="${tid}"]'); if(!b) return false; b.click(); return true;})()`);
  if (!clicked) throw new Error('tool command missing after search: ' + tid);
  await sleep(260);
  await ev(`(()=>{document.querySelector('#cadToolRun').click(); return true;})()`);
  await waitFor(`MohCAD._state.toolbox.result && MohCAD._state.toolbox.result.tool === '${tid}' && !MohCAD._state.toolbox.error`, 20000);
  return JSON.parse(await ev(`JSON.stringify(MohCAD._state.toolbox.result)`));
}
const scount = async () => JSON.parse(await ev(`JSON.stringify((()=>{const s=MohCAD._state.scene; return {id:s.document.id,total:s.entity_total,counts:s.counts,rev:s.document.revision,selected:MohCAD._state.selected.size,title:s.document.title};})())`));

await step('boot_v62_and_catalog_86_commands', async () => {
  await waitFor(`window.MohCAD && state.health && state.versionTag === '6.2.0' && !state.busy`, 30000);
  const st = JSON.parse(await ev(`JSON.stringify({v:state.versionTag,health:state.health.version,lang:MohI18n.lang,pref:MohI18n.preference})`));
  const cat = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/cad/tools')))()`));
  if (st.v !== '6.2.0' || cat.count < 86 || cat.groups.length < 11) throw new Error('catalog mismatch: ' + JSON.stringify({ st, count: cat.count, groups: cat.groups.length }));
  await ev(`switchTab('cad'); true`); await waitFor(`document.querySelectorAll('#view-cad .cad-tool').length === 12`, 12000);
  const created = JSON.parse(await ev(`(async()=>{const r=await api('/api/cad/new',{method:'POST',body:{title:'工具箱演示 6.2'}}); MohCAD.applyScene(r.document,{fit:true}); return JSON.stringify({id:r.document.document.id,layers:r.document.layers.length});})()`));
  await sleep(450);
  return { version: st.v, commands: cat.count, groups: cat.groups.length, docId: created.id, layers: created.layers };
});

await step('toolbox_ui_search_groups_and_axis_columns', async () => {
  await ev(`(async()=>{await MohCAD.openToolbox(); return true;})()`);
  await waitFor(`document.querySelectorAll('#cadToolboxRoot .cad-tcmd').length >= 15 && document.querySelectorAll('#cadToolboxRoot .cad-tbg-btn').length >= 12`, 12000);
  const ui = JSON.parse(await ev(`JSON.stringify({groups:document.querySelectorAll('#cadToolboxRoot .cad-tbg-btn').length,cards:document.querySelectorAll('#cadToolboxRoot .cad-tcmd').length,apiCount:MohCAD._state.toolbox.catalog.count})`));
  const r1 = await runTool('arch_axis_grid');
  if (!r1.ok || r1.handles.length < 10) throw new Error('axis grid failed: ' + JSON.stringify(r1).slice(0, 300));
  const r2 = await runTool('arch_column_grid');
  const s = await scount();
  if (s.total < 20) throw new Error('toolbox entities missing: ' + JSON.stringify(s));
  await shot('v62-native-toolbox-axis-columns');
  return { ui, axisHandles: r1.handles.length, columnHandles: r2.handles.length, total: s.total, counts: s.counts };
});

await step('toolbox_stair_room_hatch_site_commands', async () => {
  const ru = await runTool('arch_stair_u');
  const rect = await runTool('mod_draw_rect');
  const sel = await scount();
  if (sel.selected !== 1) throw new Error('rect result not selected: ' + JSON.stringify(sel));
  const room = await runTool('arch_room_label');
  if (room.result.area_m2 !== 0.6) throw new Error('room area wrong: ' + JSON.stringify(room.result));
  const hatch = await runTool('blk_hatch');
  if (hatch.handles.length < 1) throw new Error('hatch not created');
  const parking = await runTool('site_parking');
  const trees = await runTool('site_trees');
  const stairs = await runTool('arch_stair_straight');
  const roofs = await runTool('arch_roof_hip');
  await setToolSearch('arch_roof_hip');
  await shot('v62-native-toolbox-room-hatch');
  const s = await scount();
  if (s.total < 90 || (s.counts.HATCH || 0) < 1) throw new Error('toolbox result total unexpected: ' + JSON.stringify(s));
  return { stairU: ru.message, rect: rect.message, room: room.result, hatch: hatch.message, parking: parking.message, trees: trees.message, stair: stairs.message, roof: roofs.message, total: s.total, counts: s.counts };
});

await step('close_toolbox_fit_and_screenshot_drawing', async () => {
  await ev(`closeModal(); true`); await sleep(300);
  await ev(`(()=>{document.querySelector('#view-cad [data-cad-act="fit"]').click(); return true;})()`); await sleep(600);
  await shot('v62-native-architecture-drawing');
  const s = await scount();
  return { total: s.total, rev: s.rev, title: s.title };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
