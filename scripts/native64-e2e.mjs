// 墨衡 6.4 · 原生窗口：只读工具性能、Excel清单导出、Excel导入对比差异、Word设计说明导出。
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9383'), shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native64-e2e-report.json'));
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
async function clickSel(sel) { const ok = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`); if (!ok) throw new Error('missing selector: ' + sel); await sleep(220); }
async function setFileInput(selector, file) { const docNode = await send('DOM.getDocument', { depth: -1, pierce: true }); const q = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector }); if (!q || !q.nodeId) throw new Error('file input not found: ' + selector); await send('DOM.setFileInputFiles', { files: [file], nodeId: q.nodeId }); }

await step('boot_v64_and_prepare_drawing_with_readonly_perf', async () => {
  await waitFor(`window.MohCAD && window.MohCADOffice && state.health && state.versionTag === '6.4.0' && !state.busy`, 30000);
  await ev(`switchTab('cad'); true`); await waitFor(`document.querySelectorAll('#view-cad .cad-tool').length === 12`, 10000);
  const res = JSON.parse(await ev(`(async()=>{
    const r=await api('/api/cad/new',{method:'POST',body:{title:'6.4 清单与设计说明演示'}}); const did=r.document.document.id;
    const shapes=[
      {kind:'rect',x1:0,y1:0,x2:6000,y2:200,layer:'A-WALL'},{kind:'rect',x1:0,y1:3800,x2:6000,y2:4000,layer:'A-WALL'},
      {kind:'rect',x1:0,y1:200,x2:200,y2:3800,layer:'A-WALL'},{kind:'rect',x1:5800,y1:200,x2:6000,y2:3800,layer:'A-WALL'},
      {kind:'column',position:[400,400],width:450,depth:450,layer:'A-COLS'},{kind:'door',hinge:[500,0],swing:[1400,0]},
      {kind:'rect',x1:500,y1:500,x2:5500,y2:3500,layer:'A-SLAB'},{kind:'rect',x1:0,y1:0,x2:6000,y2:4000,layer:'A-ROOF'}
    ]; for(const s of shapes) await api('/api/cad/docs/'+did+'/entity',{method:'POST',body:s});
    const scene=await api('/api/cad/docs/'+did+'/scene'); MohCAD.applyScene(scene,{fit:true});
    const rev0=scene.document.revision, undo0=scene.document.undo_depth;
    const q1=await api('/api/cad/docs/'+did+'/tool',{method:'POST',body:{tool:'q_query',params:{}}}); const q2=await api('/api/cad/docs/'+did+'/tool',{method:'POST',body:{tool:'q_select',params:{type:'LWPOLYLINE'}}});
    return JSON.stringify({id:did,total:scene.entity_total,rev0,undo0,revAfter:q2.scene.document.revision,undoAfter:q2.scene.document.undo_depth,qEntities:q1.result.entities,selected:q2.handles.length});
  })()`));
  if (res.rev0 !== res.revAfter || res.undo0 !== res.undoAfter) throw new Error('readonly tools changed revision/undo: ' + JSON.stringify(res));
  return res;
});

await step('boq_export_xlsx_via_ui', async () => {
  await clickSel('#view-cad [data-cad-act="office"]');
  await waitFor(`document.querySelector('#cadBoqExport') && document.querySelector('#cadOfficeRoot')`, 8000);
  await clickSel('#cadBoqExport');
  await waitFor(`MohCADOffice._state.boq && MohCADOffice._state.boq.xlsx_path && !state.busy`, 30000);
  const b = JSON.parse(await ev(`JSON.stringify(MohCADOffice._state.boq)`));
  if (!fs.existsSync(b.xlsx_path) || fs.statSync(b.xlsx_path).size < 4000) throw new Error('boq xlsx missing');
  await sleep(300); await shot('v64-native-boq-export');
  return { items: b.summary.item_count, byUnit: b.summary.by_unit, xlsx: b.xlsx_path, bytes: fs.statSync(b.xlsx_path).size };
});

await step('excel_edit_and_import_compare_ui', async () => {
  const b = JSON.parse(await ev(`JSON.stringify(MohCADOffice._state.boq)`));
  const edited = path.resolve(shotsDir, 'v64-edited-boq.xlsx');
  const py = [
    'import sys', 'from openpyxl import load_workbook', 'wb=load_workbook(sys.argv[1],data_only=True)', 'ws=wb["工程量清单"]',
    'row=next(r for r in range(3,ws.max_row+1) if "墙体" in str(ws.cell(r,3).value))',
    'old=float(ws.cell(row,6).value); ws.cell(row,6).value=old-1.5; ws.cell(row,8).value=100.0; ws.cell(row,9).value=(old-1.5)*100.0',
    'nr=ws.max_row+1; ws.cell(nr,1,99); ws.cell(nr,2,"X-001"); ws.cell(nr,3,"外立面幕墙"); ws.cell(nr,4,"A-CURTAIN"); ws.cell(nr,5,"m²"); ws.cell(nr,6,20); ws.cell(nr,7,"area")',
    'wb.save(sys.argv[2]); print(row,old)'
  ].join('\n');
  execFileSync('python', ['-c', py, b.xlsx_path, edited], { stdio: 'pipe' });
  await setFileInput('#cadBoqImportFile', edited);
  await waitFor(`(MohCADOffice._state.compare && MohCADOffice._state.compare.rows && !state.busy) || MohCADOffice._state.error`, 12000);
  const dbg = JSON.parse(await ev(`JSON.stringify({error:MohCADOffice._state.error,hasCompare:!!MohCADOffice._state.compare})`));
  if (dbg.error) throw new Error('import compare UI error: ' + dbg.error);
  const cmp = JSON.parse(await ev(`JSON.stringify(MohCADOffice._state.compare)`));
  const wall = cmp.rows.find(r => r.name.includes('墙体'));
  if (!wall || Math.abs(wall.diff - 1.5) > 0.01 || Math.abs(wall.diff_amount - 150) > 0.5) throw new Error('diff mismatch: ' + JSON.stringify(wall));
  if (!fs.existsSync(cmp.export.xlsx_path)) throw new Error('compare xlsx missing');
  await sleep(300); await shot('v64-native-boq-compare');
  return { wallDiff: wall.diff, wallAmountDiff: wall.diff_amount, statusCounts: cmp.summary.status_counts, compareXlsx: cmp.export.xlsx_path };
});

await step('design_notes_word_and_excel_via_ui', async () => {
  await clickSel('#cadDesignNotes');
  await waitFor(`MohCADOffice._state.notes && MohCADOffice._state.notes.docx_path && !state.busy`, 30000);
  const n = JSON.parse(await ev(`JSON.stringify(MohCADOffice._state.notes)`));
  if (!fs.existsSync(n.docx_path) || fs.statSync(n.docx_path).size < 8000 || !fs.existsSync(n.xlsx_path)) throw new Error('design notes outputs missing');
  await sleep(300); await shot('v64-native-design-notes');
  return { docx: n.docx_path, docxBytes: fs.statSync(n.docx_path).size, xlsx: n.xlsx_path, items: n.item_count };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
