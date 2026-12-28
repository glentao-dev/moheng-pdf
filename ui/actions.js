/* 墨衡 PDF 2.0 · 弹窗、命令、事件与启动 */
'use strict';

function closeModal() { const m = $('#modalRoot'); if (m) m.innerHTML = ''; }
function showModal(html, cls = '') {
  $('#modalRoot').innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal-card ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  setTimeout(() => { const f = document.querySelector('#modalRoot input:not([readonly]), #modalRoot textarea'); if (f) f.focus(); }, 40);
}
function modalHead(kicker, title, sub = '') { return `<div class="modal-head"><div><div class="eyebrow">${esc(kicker)}</div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button class="icon-btn" data-action="modal-close" aria-label="关闭">${ico('close',18)}</button></div>`; }
function openPathModal() {
  showModal(`${modalHead('OPEN FROM DISK', '打开本机文件或文件夹', '可直接粘贴完整路径。文件夹会按文件名顺序导入其中的可支持文件；Office、CAD、图片会先转换为当前 PDF。')}<form id="pathForm" class="modal-body"><div class="field"><label>文件或文件夹路径</label><input id="openPathInput" class="input mono" placeholder="例如 D:\\文档\\报告.pdf 或 D:\\项目\\图纸" autocomplete="off"></div><div class="modal-note">${ico('info',14)} HTML 输入会保留完整反斜杠；路径可以带引号，空路径不会提交。</div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('folder',15)} 打开</button></div></form>`, 'narrow');
}
function openNewBlankModal() {
  const sizes = { A4: '210 × 297 mm', A3: '297 × 420 mm', A5: '148 × 210 mm', Letter: '8.5 × 11 in', Legal: '8.5 × 14 in' };
  showModal(`${modalHead('NEW DOCUMENT', '新建空白 PDF', '空白文档也可以用于拼页、加文字、合并与导出。')}<form id="newDocForm" class="modal-body"><div class="field"><label>文档名称</label><input id="newDocTitle" class="input" value="未命名文档" maxlength="80"></div><div class="field"><label>页面大小</label><select id="newDocSize" class="input">${Object.entries(sizes).map(([k,v]) => `<option value="${k}">${k} · ${v}</option>`).join('')}</select></div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('new',15)} 创建并打开</button></div></form>`, 'narrow');
}
function openMergeBlankModal() {
  showModal(`${modalHead('MERGE SOURCE', '新建空白来源页', '创建一份空白 PDF，并直接把第 1 页带入合并来源。')}<form id="mergeBlankForm" class="modal-body"><div class="field"><label>文档名称</label><input id="newDocTitle" class="input" value="空白来源页" maxlength="80"></div><div class="field"><label>页面大小</label><select id="newDocSize" class="input"><option value="A4">A4 · 210 × 297 mm</option><option value="A3">A3 · 297 × 420 mm</option><option value="A5">A5 · 148 × 210 mm</option><option value="Letter">Letter</option></select></div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('new',15)} 创建并预选</button></div></form>`, 'narrow');
}
function openSaveAsModal() {
  if (!state.doc) return; const d = state.doc, stem = d.title.replace(/\.[^.]+$/, ''), versions = d.versions || [];
  showModal(`${modalHead('VERSION & SAVE', '保存为新版本', '工作副本写入版本历史后，原有版本保持不动；也可以同时另存一份 PDF 到指定位置。每次显式保存都可以成为一个独立里程碑。')}<form id="saveAsForm" class="modal-body"><div class="save-doc-line">${ico('file',18)} <div><b>${esc(d.title)}</b><span>当前 v${d.current_version}${d.dirty ? ' · 含未保存修改' : ' · 与已保存版本一致'}</span></div></div><div class="field"><label>版本说明 <small>会显示在版本历史里</small></label><input id="saveLabel" class="input" value="${esc(d.last_action || ('编辑后保存 v' + (dirtyVersionNumber(versions) + 0)))}" maxlength="80"></div><div class="field"><label>另存为 PDF 到 <small>留空则只保存版本，不另外导出</small></label><input id="saveTarget" class="input mono" value="C:\\Users\\Public\\Documents\\MohPDF\\exports\\${esc(stem)}-v${String(versions.length + 1).padStart(3,'0')}.pdf"></div><label style="display:flex;align-items:flex-start;gap:8px;margin:4px 0 10px;font-size:12px;color:var(--ink-2);cursor:pointer"><input id="saveForceNew" type="checkbox" checked style="margin-top:2px;accent-color:#0f8b86"><span><b>始终创建新版本号</b><small style="display:block;color:var(--ink-3);font-weight:400;line-height:1.6;margin-top:2px">即使内容与上一版相同，也保留为独立版本（适合评审基线、发版留档）。顶部「保存」仍保持幂等，不制造重复版本。</small></span></label><div class="modal-note">${ico('shield',14)} 已保存 ${versions.length} 个版本。新版本写入独立快照；旧版本与原件字节保持不变，可在版本管理中随时恢复或分支。</div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('save',15)} 保存版本并另存</button></div></form>`, 'medium');
}
function dirtyVersionNumber(versions) { return versions.length ? versions[versions.length - 1].number : 1; }
function openVersionsModal() {
  const d = state.doc; if (!d) return; const vs = (d.versions || []).slice().reverse();
  showModal(`${modalHead('VERSION HISTORY', '版本管理', '原件与每个已保存版本独立留存；可恢复任意版本作为当前工作副本，恢复动作本身也可撤销。')}<div class="modal-body"><div class="save-doc-line">${ico('file',18)} <div><b>${esc(d.title)}</b><span>共 ${vs.length} 个版本 · 当前工作副本${d.dirty ? '有未保存修改' : '已保存'} · 当前 v${d.current_version}</span></div></div><div class="version-list">${vs.map(v => `<div class="version-row ${v.number === d.current_version ? 'current' : ''}"><span class="ver-tag">v${String(v.number).padStart(3,'0')}</span><div class="version-row-main"><b>${esc(v.label)}</b><span>${fmtTime(v.created_at)} · ${fmtBytes(v.bytes)} · SHA ${String(v.sha256 || '').slice(0, 10)}</span></div><div class="version-row-acts"><button class="btn xs" data-action="version-reveal" data-path="${esc(v.full_path || '')}">${ico('folder',12)} 定位</button><button class="btn xs primary" data-action="restore-version" data-number="${v.number}">${ico('undo',12)} 恢复</button></div></div>`).join('') || '<div class="ver-empty">尚无版本记录。</div>'}</div><div class="modal-note">${ico('info',14)} 恢复版本会把它作为工作副本并标记为未保存修改；确认内容后再另存为新版本，就能形成可回溯的新分支。</div><div class="modal-actions"><button class="btn" data-action="modal-close">关闭</button><button class="btn primary" data-action="save-as">${ico('save',15)} 保存当前为新版本</button></div></div>`, 'wide');
}

/* save / undo / restore */
async function saveQuick() {
  if (!state.doc) return;
  try { const res = await withBusy('正在保存当前文档的新版本…', () => api(`/api/docs/${state.doc.id}/save`, { method: 'POST', body: { label: state.doc.last_action || '手动保存' } })); const info = await api(`/api/docs/${state.doc.id}`); putDoc(info); state.doc = info; state.versionTag = String(info.current_version); const same = res.saved && !info.dirty; toast(same ? `当前内容已保存为 v${info.current_version}` : '保存完成'); renderAll(); }
  catch (err) { fail(err); }
}
async function saveAsSubmit() {
  const d = state.doc; if (!d) return; const label = $('#saveLabel')?.value.trim() || ''; const target = $('#saveTarget')?.value.trim() || '';
  try { const forceNew = !!$('#saveForceNew')?.checked; const res = await withBusy('正在写入新版本并另存 PDF…', () => api(`/api/docs/${d.id}/save`, { method: 'POST', body: { label, target: target || null, force_new: forceNew } })); const info = await api(`/api/docs/${d.id}`); putDoc(info); state.doc = info; state.versionTag = String(info.current_version); closeModal(); const exported = res.saved?.exported || res.saved?.target || ''; toast(exported ? `已保存 v${info.current_version}${forceNew && res.saved?.unchanged === false ? ' 独立快照' : ''}，并另存到 ${exported}` : `已保存为 v${info.current_version}`); renderAll(); }
  catch (err) { fail(err); }
}
async function undoCurrent() {
  if (!state.doc || !state.doc.can_undo) { toast('当前没有可以撤销的编辑', 'error'); return; }
  try { const res = await withBusy('正在撤销上一步编辑…', () => api(`/api/docs/${state.doc.id}/undo`, { method: 'POST', body: {} })); acceptInfo(res.document); toast('已撤销上一步，工作副本已恢复'); } catch (err) { fail(err); }
}
async function restoreVersion(number) {
  if (!state.doc) return;
  try { const res = await withBusy(`正在恢复 v${String(number).padStart(3,'0')} 到当前工作副本…`, () => api(`/api/docs/${state.doc.id}/restore`, { method: 'POST', body: { number } })); closeModal(); adoptDoc(res.document); toast(`已恢复 v${String(number).padStart(3,'0')} 的内容；可继续编辑或保存为新版本`); } catch (err) { fail(err); }
}
async function revealPath(path) {
  try { await api('/api/reveal', { method: 'POST', body: { path } }); } catch (err) { fail(err); }
}

/* native open/upload and merge source intake */
function pickFiles(context) { const f = $('#fileInput'); f.dataset.context = context || 'read'; f.click(); }
function pickFolder(context) { const f = $('#folderInput'); f.dataset.context = context || 'merge'; f.click(); }
async function uploadOne(file) {
  let res;
  if (file.path && window.mohpdf && window.mohpdf.importPath) { res = await api('/api/docs/open', { method: 'POST', body: { path: file.path } }); return res.document || res.documents?.[0]; }
  const raw = await file.arrayBuffer(); res = await api(`/api/docs/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', raw });
  return res.document;
}
async function handleFiles(files, context) {
  const arr = Array.from(files || []); if (!arr.length) return; const made = [];
  try {
    for (let n = 0; n < arr.length; n++) {
      const f = arr[n]; busyShow(`正在导入 ${f.name}（${n + 1}/${arr.length}）…`);
      try { const info = await uploadOne(f); if (info) { putDoc(info); made.push(info); } }
      finally { busyHide(); }
    }
    if (!made.length) throw new Error('没有文件导入成功');
    if (context === 'merge') {
      const m = state.merge; state.tab = 'merge'; updateMergeActive(); m.activeId = made[0].id; m.picked = new Set([0]); m.step = 2; m.title = m.title || '';
      ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'merge')); renderAll(); toast(`已添加 ${made.length} 个来源文档，可挑页并加入最终顺序`);
    } else if (context === 'convert') {
      state.tab = 'convert'; ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'convert')); adoptDoc(made[made.length - 1]); toast(`已导入 ${made.length} 个文件并转为 PDF，当前打开：${made[made.length - 1].title}`);
    } else { state.tab = 'read'; ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'read')); adoptDoc(made[0]); toast(made.length > 1 ? `已导入 ${made.length} 个文件，当前打开：${made[0].title}` : `已打开：${made[0].title}`); }
  } catch (err) { fail(err); }
}
async function openPathSubmit() {
  const input = $('#openPathInput'), path = (input?.value || '').trim().replace(/^"|"$/g, ''); if (!path) { toast('请填写本机文件或文件夹路径', 'error'); input?.focus(); return; }
  try { const res = await withBusy('正在打开并导入本机文件…', () => api('/api/docs/open', { method: 'POST', body: { path } })); closeModal(); const docs = res.documents || [res.document]; docs.forEach(putDoc); state.tab = 'read'; ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'read')); adoptDoc(docs[0]); toast(`已打开 ${docs.length} 个文件，当前：${docs[0].title}`); } catch (err) { fail(err); }
}
async function newDocSubmit(mode = 'read') {
  const title = $('#newDocTitle')?.value.trim() || '未命名文档', size = $('#newDocSize')?.value || 'A4';
  try { const res = await withBusy('正在创建空白 PDF…', () => api('/api/docs/new', { method: 'POST', body: { title, size } })); putDoc(res.document); closeModal(); if (mode === 'merge') { state.tab = 'merge'; ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'merge')); updateMergeActive(); state.merge.activeId = res.document.id; state.merge.picked = new Set([0]); renderAll(); toast('已创建空白来源页并预选第 1 页'); } else { switchTab('read'); adoptDoc(res.document); toast('已创建空白文档，可叠加文字或切到页面编辑'); } } catch (err) { fail(err); }
}
async function openDocById(id) {
  if (!id) return; if (state.doc && state.doc.id === id && state.doc.pages) { switchTab('read'); return; }
  try { const info = await withBusy('正在打开文档会话…', () => api(`/api/docs/${id}`)); switchTab('read'); adoptDoc(info); } catch (err) { fail(err); }
}

/* text selection / OCR */
async function copyText(text, label) {
  if (!text || !text.trim()) { toast('没有可复制的文字；扫描页请先 OCR 识别', 'error'); return false; }
  try { if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text); else throw new Error('fallback'); }
  catch (err) { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove(); if (!ok) { toast('系统剪贴板暂不可用，请在页面上拖选后按 Ctrl+C', 'error'); return false; } }
  toast(`已复制${label || '文字'}（${text.length} 字符），可到其他软件直接粘贴`); return true;
}
async function copyCurrentPage() {
  if (!state.doc) return; try { const r = await api(`/api/docs/${state.doc.id}/text?pages=${state.page + 1}`); await copyText(r.pages?.[0]?.text || '', `第 ${state.page + 1} 页`); } catch (err) { fail(err); }
}
async function copyAllText() {
  if (!state.doc) return; try { const r = await withBusy('正在提取当前文档全文…', () => api(`/api/docs/${state.doc.id}/text?pages=all`)); await copyText((r.pages || []).map(p => p.text).join('\n\n'), '全文'); } catch (err) { fail(err); }
}
function pickSpanAt(rx, ry) {
  const spans = (state.layout?.spans || []).filter(s => s.text && s.text.trim()); if (!spans.length) return null; let best = null, bestDist = 1e9;
  for (const s of spans) {
    const w = Math.max(s.w || 0, s.size * Math.min(s.text.length, 3) * 0.55);
    if (s.horizontal) { const dx = rx < s.x ? s.x - rx : rx > s.x + w ? rx - s.x - w : 0, dy = ry < s.y ? s.y - ry : ry > s.y + (s.h || s.size * 1.45) ? ry - s.y - (s.h || s.size * 1.45) : 0, dist = dx * 2 + dy; if (dx < 0.02 && dy < 0.045 && dist < bestDist) { best = s; bestDist = dist; } }
  }
  return best;
}
async function runOcr() {
  const d = state.doc; if (!d) { toast('请先打开文档', 'error'); return; } const input = $('#ocrPagesInput'); if (input) state.ocrPages = input.value.trim();
  try { const res = await withBusy('正在识别当前文档并生成可搜索文字层…', () => api(`/api/docs/${d.id}/ocr`, { method: 'POST', body: { pages: state.ocrPages || null, dpi: 220, engine: 'auto' } })); adoptDoc(res.document); toast(`OCR 完成（${res.engine || '本机引擎'}）：识别 ${res.ocr_lines ?? '若干'} 行，已写回当前文档工作副本`); renderAll(); } catch (err) { fail(err); }
}
function startAddText() {
  if (!state.doc) { toast('请先打开文档', 'error'); return; }
  if (state.tab !== 'pages') { state.tab = 'pages'; ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', t === 'pages')); }
  state.posMode = true; state.textPos = null; renderAll();
}
function cancelAddText() { state.posMode = false; state.textPos = null; renderAll(); }
async function submitAddText() {
  const d = state.doc; if (!d) return; const ta = $('#addTextInput'); if (ta) state.addDraft = ta.value; const text = (state.addDraft || '').trim(); if (!text) { toast('请先输入要叠加的文字内容', 'error'); ta?.focus(); return; }
  const size = Number($('#addSizeInput')?.value || state.addSize) || 18, color = $('#addColorInput')?.value || state.addColor || '#c4472d';
  state.addSize = clamp(size, 6, 144); state.addColor = color;
  const pos = (state.posMode && state.textPos && state.textPos.page === state.page) ? state.textPos : { page: state.page, x: 0.08, y: 0.08 };
  try { const res = await withBusy('正在把文字写入当前页面…', () => api(`/api/docs/${d.id}/text/add`, { method: 'POST', body: { page: pos.page, x: pos.x, y: pos.y, text, size: state.addSize, color } })); state.posMode = false; state.textPos = null; state.addDraft = ''; acceptInfo(res.document); toast('文字已叠加到当前工作副本，可撤销或保存版本'); } catch (err) { fail(err); }
}

/* page operations */
function selectedPagesOrCurrent() { return state.selected.size ? Array.from(state.selected).sort((a,b)=>a-b) : [state.page]; }
async function pageOp(kind, extra = {}, opts = {}) {
  const d = state.doc; if (!d) return; const body = { ...extra };
  try { const res = await withBusy(opts.busy || '正在更新当前文档页面…', () => api(`/api/docs/${d.id}/pages/${kind}`, { method: 'POST', body })); const keep = opts.keepSelection ? new Set(Array.from(state.selected).filter(i => i < res.document.page_count)) : new Set(); state.selected = keep; acceptInfo(res.document, true); if (opts.toast) toast(opts.toast); if (opts.jump != null) goToPage(Math.min(opts.jump, res.document.page_count - 1)); if (opts.after) await opts.after(res); } catch (err) { fail(err); }
}
function rotateSelected(angle) { pageOp('rotate', { pages: selectedPagesOrCurrent(), angle }, { busy: '正在旋转所选页面…', keepSelection: true, toast: `已旋转 ${angle > 0 ? '右' : '左'}转 90°` }); }
function duplicateSelected() { pageOp('duplicate', { pages: selectedPagesOrCurrent() }, { busy: '正在复制所选页面…', toast: '已把所选页面的副本追加到文末' }); }
function deleteSelected() {
  const d = state.doc; if (!d) return; const pages = selectedPagesOrCurrent(); if (pages.length >= d.page_count) { toast('当前文档只剩这些页面，不能全部删除', 'error'); return; }
  pageOp('delete', { pages }, { busy: '正在删除所选页面…', toast: `已删除 ${pages.length} 页` });
}
function insertBlank() { pageOp('blank', { after: state.page, width: state.doc.pages[state.page].width, height: state.doc.pages[state.page].height }, { busy: '正在插入空白页…', toast: '已在当前页后插入一张同尺寸空白页', jump: state.page + 1 }); }
async function extractSelected() {
  const d = state.doc; if (!d) return; const pages = selectedPagesOrCurrent();
  try { const res = await withBusy('正在把所选页面提取为新 PDF…', () => api(`/api/docs/${d.id}/pages/extract`, { method: 'POST', body: { pages } })); toast(`已提取 ${res.pages || pages.length} 页到 ${res.output || '导出目录'}`); if (res.output) await revealPath(res.output); } catch (err) { fail(err); }
}
function moveCurrent(delta) {
  const d = state.doc, from = state.page, to = state.page + delta; if (to < 0 || to >= d.page_count) { toast('已经到达页面边界', 'error'); return; }
  const order = Array.from({ length: d.page_count }, (_, i) => i); [order[from], order[to]] = [order[to], order[from]];
  pageOp('reorder', { order }, { busy: '正在调整页面顺序…', keepSelection: false, toast: `第 ${from + 1} 页已移到第 ${to + 1} 页`, jump: to });
}
async function commitPageDrag(from, to) {
  const d = state.doc; if (!d || from === to || to < 0 || to >= d.page_count) return;
  const order = d.pages.map(p => p.index); const [x] = order.splice(from, 1); order.splice(to, 0, x);
  await pageOp('reorder', { order }, { busy: '正在按新顺序重排当前文档…', toast: `第 ${from + 1} 页已移到第 ${to + 1} 页`, jump: to });
}

/* print */
async function openPrintModal() {
  if (!state.doc) return; const p = state.print; p.result = null; p.error = ''; p.loading = true;
  showModal(`${modalHead('PRINT CURRENT DOCUMENT', '打印当前文档', '打印使用当前工作副本生成独立快照；编辑内容不会直接写入原稿。')}<div class="modal-body"><div class="print-loading"><span class="spinner"></span> 正在读取本机打印机列表…</div></div>`, 'medium');
  try { const res = await api('/api/printers'); p.printers = res.printers || []; p.loading = false; const def = p.printers.find(x => x.default) || p.printers[0]; p.printer = def ? def.name : ''; renderPrintModal(); } catch (err) { p.loading = false; p.printers = []; p.error = err.message; renderPrintModal(); }
}
function renderPrintModal() {
  const d = state.doc, p = state.print; if (!d) return;
  const printers = p.printers || [];
  showModal(`${modalHead('PRINT CURRENT DOCUMENT', '打印当前文档', '打印使用当前工作副本生成独立快照；编辑内容不会直接写入原稿。')}<div class="modal-body"><div class="save-doc-line">${ico('print',19)} <div><b>${esc(d.title)}</b><span>${d.page_count} 页 · 当前工作副本 v${d.current_version}${d.dirty ? ' · 包含未保存修改' : ''}</span></div></div>
    ${printers.length ? `<div class="field"><label>本机打印机</label><select id="printPrinter" class="input">${printers.map(x => `<option value="${esc(x.name)}" ${x.name === p.printer ? 'selected' : ''}>${esc(x.name)}${x.default ? ' · 默认' : ''} · ${esc(x.status || '')}</option>`).join('')}</select></div>` : `<div class="no-printer-box">${ico('info',19)} <div><b>系统没有报告可用打印机</b><span>仍可生成打印快照（独立 PDF），之后在本机或别的电脑上打印；也可以直接另存为新版本。</span></div></div>`}
    <div class="print-options"><div class="field"><label>打印范围 <small>留空 = 全部页</small></label><input id="printPages" class="input" value="${esc(p.pages)}" placeholder="例如 1-3,5"></div><div class="field"><label>份数 <small>1–99</small></label><input id="printCopies" class="input" type="number" min="1" max="99" value="${p.copies || 1}"></div></div>
    ${p.error ? `<div class="error-box">${ico('info',16)} ${esc(p.error)}</div>` : ''}${p.result ? `<div class="print-result success"><div class="print-result-title">${ico('check',16)} ${esc(p.result.message || '打印快照已生成')}</div><div class="mono path-inline">${esc(p.result.prepared || '')}</div><div class="btn-row mt8"><button class="btn sm" data-action="print-reveal">${ico('folder',14)} 定位打印快照</button><button class="btn sm" data-action="print-open-snapshot">${ico('file',14)} 打开快照会话</button></div></div>` : ''}
    <div class="modal-note">${ico('shield',14)} 选项「打印」会把快照交给 Windows 打印处理器并进入系统打印队列；「生成打印快照」只保存已按范围和份数排好的 PDF，不提交作业。</div><div class="modal-actions"><button class="btn" data-action="modal-close">关闭</button><button class="btn" data-action="print-run" data-dry="1">${ico('file',15)} 生成打印快照</button><button class="btn primary" data-action="print-run" data-dry="0" ${disabledIf(!printers.length)}>${ico('print',15)} 打印当前文档</button></div></div>`, 'medium');
}
async function runPrint(dry) {
  const d = state.doc, p = state.print; if (!d) return;
  const sel = $('#printPrinter'); if (sel) p.printer = sel.value; const pagesEl = $('#printPages'), copiesEl = $('#printCopies'); if (pagesEl) p.pages = pagesEl.value.trim(); if (copiesEl) p.copies = clamp(Number(copiesEl.value) || 1, 1, 99);
  p.error = ''; p.result = null;
  try { p.result = await withBusy(dry ? '正在生成按页范围和份数排好的打印快照…' : '正在提交快照到系统打印队列…', () => api('/api/print', { method: 'POST', body: { id: d.id, printer: p.printer || null, copies: p.copies, pages: p.pages || null, dry_run: !!dry } })); toast(dry ? '打印快照已生成' : (p.result.message || '已提交打印队列')); }
  catch (err) { p.error = err.message; fail(err); }
  renderPrintModal();
}

/* merge tools */
function mergePickMode(mode) {
  const m = state.merge, d = docById(m.activeId); if (!d) { toast('请先添加或选择来源文档', 'error'); return; }
  const n = d.page_count, all = Array.from({ length: n }, (_, i) => i);
  if (mode === 'all') m.picked = new Set(all); else if (mode === 'none') m.picked.clear();
  else if (mode === 'odd') m.picked = new Set(all.filter(i => i % 2 === 0)); else if (mode === 'even') m.picked = new Set(all.filter(i => i % 2 === 1));
  renderMergeView();
}
function mergeDuplicateSelected() {
  const m = state.merge, sel = m.items.filter(it => m.selected.has(it.key)); if (!sel.length) return;
  const clones = sel.map(it => ({ ...it, key: uid() })); m.items.push(...clones); m.selected = new Set(clones.map(x => x.key));
  m.items.forEach((it, i) => it.order = i); toast(`已复制 ${clones.length} 页到顺序末尾，可继续拖动`); renderMergeView();
}
function mergeRemoveSelected() {
  const m = state.merge; m.items = m.items.filter(it => !m.selected.has(it.key)); m.selected.clear(); renderMergeView();
}
function adjustMergeSlider(kind) {
  const m = state.merge; const ci = mergePreviewInfo();
  if (kind === 'lib') {
    $$('.lib-thumb').forEach(el => { el.style.width = ci.w + 'px'; const w = el.querySelector('.lib-img-wrap'); if (w) w.style.height = ci.th + 'px'; });
    const grid = $('#pickGrid .pick-grid'); if (grid) grid.style.gridTemplateColumns = `repeat(auto-fill,minmax(${ci.w}px,1fr))`;
  } else { $$('.seq-item').forEach(el => { el.style.width = ci.seqW + 'px'; const t = el.querySelector('.seq-thumb'); if (t) t.style.height = ci.seqH + 'px'; }); }
}

/* action dispatcher */
document.addEventListener('click', async e => {
  const target = e.target.closest('[data-action]'); if (!target) return; const action = target.dataset.action; const m = state.merge;
  // HTMLButtonElement.type defaults to "submit" even without a form; only
  // leave real form submission buttons to the submit handler below.
  if (target.tagName === 'BUTTON' && target.getAttribute('type') === 'submit' && target.closest('form')) return;
  try {
    switch (action) {
      case 'modal-backdrop': if (e.target === target) closeModal(); break;
      case 'modal-close': closeModal(); break;
      case 'open-file': pickFiles('read'); break;
      case 'convert-import': pickFiles('convert'); break;
      case 'merge-open-files': pickFiles('merge'); break;
      case 'merge-open-folder': pickFolder('merge'); break;
      case 'merge-open-task': openMergeBlankModal(); break;
      case 'open-path': openPathModal(); break;
      case 'new-blank': openNewBlankModal(); break;
      case 'open-doc': await openDocById(target.dataset.id); break;
      case 'set-tab': switchTab(target.dataset.tab); break;
      case 'focus-select': switchTab('read'); state.pickedSpan = null; $('#pageScroll')?.focus(); toast('在页面上按住鼠标左键拖选文字，再按 Ctrl+C；也可单击一行后按 Ctrl+C'); break;
      case 'copy-page': await copyCurrentPage(); break;
      case 'copy-all': await copyAllText(); break;
      case 'start-add-text': startAddText(); break;
      case 'cancel-add-text': cancelAddText(); break;
      case 'submit-add-text': await submitAddText(); break;
      case 'quick-export': state.export.format = target.dataset.format || 'docx'; state.export.target = ''; state.export.result = null; state.export.error = ''; switchTab('convert'); setTimeout(() => $('#exportTarget')?.focus(), 80); break;
      case 'run-ocr': await runOcr(); break;
      case 'save-quick': await saveQuick(); break;
      case 'save-as': openSaveAsModal(); break;
      case 'open-versions': openVersionsModal(); break;
      case 'restore-version': await restoreVersion(Number(target.dataset.number)); break;
      case 'version-reveal': await revealPath(target.dataset.path || ''); break;
      case 'undo': await undoCurrent(); break;
      case 'open-print': await openPrintModal(); break;
      case 'print-run': await runPrint(target.dataset.dry === '1'); break;
      case 'print-reveal': await revealPath(state.print.result?.prepared || ''); break;
      case 'print-open-snapshot': { const path = state.print.result?.prepared; if (!path) break; closeModal(); try { const res = await withBusy('正在打开打印快照…', () => api('/api/docs/open', { method: 'POST', body: { path } })); (res.documents || []).forEach(putDoc); switchTab('read'); adoptDoc(res.document); } catch (err) { fail(err); } break; }
      case 'prev-page': goToPage(state.page - 1); break;
      case 'next-page': goToPage(state.page + 1); break;
      case 'zoom-in': setZoom(currentZoom() + 0.12); break;
      case 'zoom-out': setZoom(currentZoom() - 0.12); break;
      case 'zoom-fit': state.fit = true; state.zoom = 1; syncPage(); break;
      case 'thumb-click': { const i = Number(target.dataset.index); if (state.tab === 'pages') { if (state.selected.has(i)) state.selected.delete(i); else state.selected.add(i); state.page = i; syncPage(); } else goToPage(i); break; }
      case 'select-all-pages': state.selected = new Set(state.doc.pages.map(p => p.index)); renderAll(); break;
      case 'clear-selection': state.selected.clear(); renderAll(); break;
      case 'rotate-left': rotateSelected(-90); break;
      case 'rotate-right': rotateSelected(90); break;
      case 'duplicate-pages': duplicateSelected(); break;
      case 'delete-pages': deleteSelected(); break;
      case 'insert-blank': insertBlank(); break;
      case 'extract-pages': await extractSelected(); break;
      case 'move-page-up': moveCurrent(-1); break;
      case 'move-page-down': moveCurrent(1); break;
      case 'merge-thumb': { const i = Number(target.dataset.index); if (m.picked.has(i)) m.picked.delete(i); else m.picked.add(i); renderMergeView(); break; }
      case 'merge-pick-all': mergePickMode('all'); break;
      case 'merge-pick-none': mergePickMode('none'); break;
      case 'merge-pick-odd': mergePickMode('odd'); break;
      case 'merge-pick-even': mergePickMode('even'); break;
      case 'merge-add-picked': mergeAddPicked(); break;
      case 'merge-clear-seq': e.stopPropagation(); m.items = []; m.selected.clear(); renderMergeView(); break;
      case 'merge-seq-click': { const key = target.dataset.key || target.closest('.seq-item')?.dataset.key; if (!key) break; if (m.selected.has(key)) m.selected.delete(key); else m.selected.add(key); renderMergeView(); break; }
      case 'merge-remove-one': { e.stopPropagation(); const key = target.dataset.key || target.closest('.seq-item')?.dataset.key; m.items = m.items.filter(it => it.key !== key); m.selected.delete(key); renderMergeView(); break; }
      case 'merge-seq-all': if (m.selected.size === m.items.length) m.selected.clear(); else m.selected = new Set(m.items.map(it => it.key)); renderMergeView(); break;
      case 'merge-seq-duplicate': mergeDuplicateSelected(); break;
      case 'merge-remove-selected': mergeRemoveSelected(); break;
      case 'merge-generate': await mergeGenerate(); break;
      case 'export-pick': state.export.format = target.dataset.format; state.export.target = ''; state.export.result = null; state.export.error = ''; renderConvertView(); break;
      case 'export-run': await exportRun(); break;
      case 'export-pick-target': { const inp = $('#exportTarget'); if (inp) { inp.focus(); inp.select(); toast('可直接输入或粘贴完整输出路径，例如 D:\\输出\\报告.docx'); } break; }
      case 'export-open-folder': case 'open-exports': { const r = state.export.result; let path = state.health?.exports || ''; if (r?.output) { path = r.output; if (/\.[a-zA-Z0-9]+$/.test(path.split(/[\\/]/).pop() || '')) path = path.replace(/[\\/][^\\/]+$/, ''); } if (path) await revealPath(path); break; }
      case 'compare-run': await compareRun(); break;
      case 'compare-swap': { const tmp = state.compare.oldId; state.compare.oldId = state.compare.newId; state.compare.newId = tmp; state.compare.result = null; renderCompareView(); break; }
      case 'compare-open-annotated': { const r = state.compare.result; if (!r) break; if (target.dataset.side === 'new') await openDocById(r.new_id || state.compare.newId); else { if (r.annotated_doc) { if (!r.annotated_doc.pages) { try { const info = await api(`/api/docs/${r.annotated_doc.id}`); putDoc(info); adoptDoc(info); } catch (err) { fail(err); } } else { switchTab('read'); adoptDoc(r.annotated_doc); } } else await openDocById(r.annotated_doc?.id); } break; }
      case 'open-diff': openDiffAt(Number(target.dataset.idx)); break;
    }
  } catch (err) { fail(err); }
});

document.addEventListener('submit', async e => {
  const f = e.target; e.preventDefault();
  if (f.id === 'pathForm') await openPathSubmit();
  else if (f.id === 'newDocForm') await newDocSubmit('read');
  else if (f.id === 'mergeBlankForm') await newDocSubmit('merge');
  else if (f.id === 'saveAsForm') await saveAsSubmit();
});
document.addEventListener('input', e => {
  const t = e.target, m = state.merge;
  if (t.id === 'libSizeSlider') { m.libSize = Number(t.value); adjustMergeSlider('lib'); }
  else if (t.id === 'seqSizeSlider') { m.seqSize = Number(t.value); adjustMergeSlider('seq'); }
  else if (t.id === 'addTextInput' || t.id === 'addSizeInput' || t.id === 'addColorInput') { state.addDraft = $('#addTextInput')?.value || ''; state.addSize = Number($('#addSizeInput')?.value) || 18; state.addColor = $('#addColorInput')?.value || '#c4472d'; }
  else if (t.id === 'ocrPagesInput') state.ocrPages = t.value;
  else if (t.id === 'exportPages') state.export.pages = t.value;
  else if (t.id === 'exportTarget') state.export.target = t.value;
  else if (t.id === 'exportDpi') state.export.dpi = Number(t.value) || 150;
  else if (t.id === 'printPages') state.print.pages = t.value;
  else if (t.id === 'printCopies') state.print.copies = Number(t.value) || 1;
  else if (t.id === 'mergeTitle') state.merge.title = t.value;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'compareOld') { state.compare.oldId = t.value; state.compare.result = null; renderCompareView(); }
  else if (t.id === 'compareNew') { state.compare.newId = t.value; state.compare.result = null; renderCompareView(); }
  else if (t.id === 'mergeDocSelect') { state.merge.activeId = t.value; state.merge.picked.clear(); state.merge.anchor = null; renderMergeView(); }
  else if (t.id === 'pageInput') { const n = Number(t.value); if (Number.isFinite(n) && state.doc) goToPage(Math.round(n) - 1); }
});
document.addEventListener('animationend', () => {}, false);
function onFilePicked(input, context) { const files = Array.from(input.files || []); input.value = ''; if (files.length) handleFiles(files, context); }

/* pointer selection, page text and position marker */
document.addEventListener('pointerdown', e => {
  const surf = e.target.closest?.('#pageSurface, #editSurface'); if (!surf || !state.doc) return;
  if (state.posMode && state.tab === 'pages') {
    e.preventDefault(); const r = surf.getBoundingClientRect(); const x = clamp((e.clientX - r.left) / r.width, 0.005, 0.95), y = clamp((e.clientY - r.top) / r.height, 0.005, 0.95);
    state.textPos = { page: state.page, x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) }; paintSurface(surf, state.doc); toast('已定位文字落点；在右侧输入内容后点击「写入当前工作副本」'); const ta = $('#addTextInput'); if (ta) { ta.focus(); } return;
  }
  state._down = { x: e.clientX, y: e.clientY };
});
document.addEventListener('click', async e => {
  const surf = e.target.closest?.('#pageSurface'); if (!surf || !state.doc || state.posMode || state.tab !== 'read') return;
  const down = state._down; if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const sel = window.getSelection(); if (sel && String(sel).trim()) return;
  await ensureLayout(); if (!state.layout) return; const r = surf.getBoundingClientRect(); const s = pickSpanAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  state.pickedSpan = s ? { page: state.page, text: s.text } : null;
  if (s) { toast(`已选中：${s.text.length > 42 ? s.text.slice(0, 42) + '…' : s.text}  ·  Ctrl+C 复制`, 'ok', 2300); } else { state.pickedSpan = null; }
});
document.addEventListener('keydown', async e => {
  const modal = !!$('#modalRoot .modal-card');
  if (e.key === 'Escape') { if (modal) { closeModal(); e.preventDefault(); return; } if (state.posMode) { cancelAddText(); return; } }
  const tag = (e.target.tagName || '').toUpperCase(), editing = ['INPUT','TEXTAREA','SELECT'].includes(tag) || e.target.isContentEditable;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); if (modal) { const f = $('#saveAsForm'); if (f) f.requestSubmit(); } else await saveQuick(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); if (!modal) pickFiles('read'); return; }
  if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); if (!modal) await openPrintModal(); return; }
  if (editing || modal || !state.doc) return;
  if (ctrl && e.key.toLowerCase() === 'c') { const sel = window.getSelection(); if (sel && String(sel).trim()) return; if (state.pickedSpan) { e.preventDefault(); await copyText(state.pickedSpan.text, '所选文字'); } return; }
  if (ctrl && (e.key === '0')) { e.preventDefault(); state.fit = true; syncPage(); return; }
  if (ctrl && ['+','='].includes(e.key)) { e.preventDefault(); setZoom(currentZoom() + 0.12); return; }
  if (ctrl && e.key === '-') { e.preventDefault(); setZoom(currentZoom() - 0.12); return; }
  if (['read','pages'].includes(state.tab) && state.tab !== 'pages' || (state.tab === 'pages' && state.selected.size === 0)) {
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goToPage(state.page - 1); }
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goToPage(state.page + 1); }
  }
  if (state.tab === 'pages' && !state.posMode && e.key === 'Delete' && state.selected.size) { e.preventDefault(); deleteSelected(); }
});
document.addEventListener('wheel', e => { if (!e.ctrlKey || !state.doc) return; if (!e.target.closest?.('.page-scroll')) return; e.preventDefault(); setZoom(currentZoom() + (e.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });

/* drag reorder for thumbnails and final sequence, drop external files */
let dragCtx = null;
document.addEventListener('dragstart', e => {
  const seq = e.target.closest?.('.seq-item'); const thumb = e.target.closest?.('.thumb-item[draggable="true"]');
  if (seq && state.tab === 'merge') { dragCtx = { type: 'seq', key: seq.dataset.key, copy: e.ctrlKey }; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', 'seq:' + seq.dataset.key); seq.classList.add('dragging'); }
  else if (thumb && state.tab === 'pages') { dragCtx = { type: 'thumb', index: Number(thumb.dataset.index) }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'thumb:' + dragCtx.index); thumb.classList.add('dragging'); }
});
document.addEventListener('dragend', e => { $$('.dragging,.drop-before,.drop-after,.drop-target,.drop-end,.drag-over').forEach(el => el.classList.remove('dragging','drop-before','drop-after','drop-target','drop-end','drag-over')); dragCtx = null; });
document.addEventListener('dragover', e => {
  const hasFiles = Array.from(e.dataTransfer?.types || []).includes('Files');
  if (hasFiles) { e.preventDefault(); const ctx = e.target.closest?.('#importDrop,#view-convert') ? 'convert' : e.target.closest?.('#view-merge') ? 'merge' : 'read'; const zone = ctx === 'merge' ? (e.target.closest?.('.merge-grid') || $('.merge-grid')) : ctx === 'convert' ? (e.target.closest?.('#importDrop') || $('#importDrop')) : (e.target.closest?.('.page-stage,.edit-stage') || document.body); $$('.drag-over').forEach(el => { if (el !== zone) el.classList.remove('drag-over'); }); if (zone) { zone.classList.add('drag-over'); e.dataTransfer.dropEffect = 'copy'; } return; }
  if (!dragCtx) return;
  if (dragCtx.type === 'seq') { const zone = e.target.closest?.('#seqDrop'); if (!zone) return; e.preventDefault(); e.dataTransfer.dropEffect = dragCtx.copy || e.ctrlKey ? 'copy' : 'move'; $$('.seq-item').forEach(el => el.classList.remove('drop-before','drop-after')); zone.classList.remove('drop-end'); const it = e.target.closest?.('.seq-item'); if (it && zone.contains(it)) { const r = it.getBoundingClientRect(); (e.clientX > r.left + r.width / 2 ? it.classList : it.classList).add(e.clientX > r.left + r.width / 2 ? 'drop-after' : 'drop-before'); } else zone.classList.add('drop-end'); }
  else if (dragCtx.type === 'thumb') { const it = e.target.closest?.('.thumb-item'); if (!it) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; $$('.thumb-item').forEach(el => el.classList.remove('drop-target')); if (Number(it.dataset.index) !== dragCtx.index) it.classList.add('drop-target'); }
});
document.addEventListener('drop', async e => {
  const hasFiles = Array.from(e.dataTransfer?.types || []).includes('Files');
  if (hasFiles) { e.preventDefault(); $$('.drag-over').forEach(el => el.classList.remove('drag-over')); const files = Array.from(e.dataTransfer.files || []); if (!files.length) return; const ctx = e.target.closest?.('#importDrop,#view-convert') ? 'convert' : e.target.closest?.('#view-merge') ? 'merge' : 'read'; await handleFiles(files, ctx); return; }
  if (!dragCtx) return; const ctx = dragCtx; dragCtx = null;
  if (ctx.type === 'seq') { const it = e.target.closest?.('.seq-item'); const before = it?.classList.contains('drop-before'); const after = it?.classList.contains('drop-after'); let targetKey = it && (before || after) ? it.dataset.key : null, place = after ? 'after' : 'before'; if (it && !before && !after) { const r = it.getBoundingClientRect(); place = e.clientX > r.left + r.width / 2 ? 'after' : 'before'; }
    if (mergeReorder(ctx.key, targetKey, place, ctx.copy || e.ctrlKey)) { state.merge.selected.clear(); e.preventDefault(); renderMergeView(); } }
  else if (ctx.type === 'thumb') { const it = e.target.closest?.('.thumb-item'); if (!it) return; e.preventDefault(); let to = Number(it.dataset.index); if (to === ctx.index) return; if (ctx.index < to) to -= 1; await commitPageDrag(ctx.index, to); }
});

window.addEventListener('error', e => { if (e.message && !/ResizeObserver/.test(e.message)) toast('界面脚本异常：' + e.message, 'error', 5000); });
async function boot() {
  try {
    const [health, formats, docs] = await Promise.all([api('/api/health'), api('/api/formats'), api('/api/docs')]);
    state.health = health; state.formats = formats.formats || []; state.importExt = formats.import_extensions || []; state.docs = docs.docs || []; state.versionTag = String(health.version || '2.0');
    if (state.docs.length) state.docId = null;
  } catch (err) { toast('本地文档服务尚未就绪：' + err.message, 'error', 9000); }
  const fileInput = $('#fileInput'), folderInput = $('#folderInput');
  fileInput.addEventListener('change', () => onFilePicked(fileInput, fileInput.dataset.context || 'read'));
  folderInput.addEventListener('change', () => onFilePicked(folderInput, folderInput.dataset.context || 'merge'));
  updateMergeActive(); renderAll();
  if (window.MohShell && window.MohShell.restoreSession) { try { await window.MohShell.restoreSession(); } catch (e) {} }
  if (window.mohpdf && window.mohpdf.ready) { try { await window.mohpdf.ready(); } catch (e) {} }
}
document.addEventListener('DOMContentLoaded', boot);
// The packaged desktop launcher uses this lightweight presence signal to
// stop its private local server after the application window has closed.
setInterval(() => { fetch('/api/ping', { method: 'POST' }).catch(() => {}); }, 4000);
