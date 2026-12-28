/* 墨衡 PDF 2.0 · 合并组装、格式转换与版本对比 */
'use strict';

function renderAll() {
  renderTop(); renderRibbon(); renderReadSidebar();
  if (state.tab === 'read') renderReaderView();
  else if (state.tab === 'pages') renderEditView();
  else if (state.tab === 'cad') window.MohCAD && MohCAD.render();
  else if (state.tab === 'merge') renderMergeView();
  else if (state.tab === 'convert') renderConvertView();
  else if (state.tab === 'compare') renderCompareView();
  else if (state.tab === 'editorial') window.MohEditorial && MohEditorial.render();
  else if (state.tab === 'ebooks') window.MohExt && MohExt.renderBooks();
  else if (state.tab === 'tools') window.MohExt && MohExt.renderTools();
  else if (state.tab === 'file') window.MohFileCenter && MohFileCenter.render();
  else if (state.tab === 'suite') window.MohSuite && MohSuite.render();
  renderStatus();
  if (['ebooks','tools'].includes(state.tab) && window.MohExt) MohExt.status();
}
function goToPage(index) {
  if (!state.doc) return;
  state.page = clamp(index, 0, state.doc.page_count - 1); syncPage();
}
function setZoom(z) { if (!state.doc) return; state.fit = false; state.zoom = clamp(z, 0.3, 3); syncPage(); }
function syncPage() { state.layout = null; state.layoutKey = null; if (state.tab === 'read') { renderReaderView(); renderStatus(); const sc = $('#pageScroll'); if (sc) sc.scrollTop = 0; } else if (state.tab === 'pages') { renderEditView(); renderStatus(); } }

/* ───────────── merge assembly ───────────── */
function ensureMergeItems(m) {
  if (!(m.removedIds instanceof Set)) m.removedIds = new Set(m.removedIds || []);
  if (!(m.checkedDocs instanceof Set)) m.checkedDocs = new Set(m.checkedDocs || []);
  m.items = (m.items || []).filter(it => docById(it.doc_id) && !m.removedIds.has(it.doc_id)).map((it, idx) => {
    const d = docById(it.doc_id), pages = (d.pages || []).map(p => p.index);
    return { key: it.key || uid(), doc_id: it.doc_id, page: Number.isInteger(it.page) ? it.page : 0, page_count: pages.length || d.page_count || 1, title: d.title, _rev: d._rev || d.updated_at, pageLabels: pages.length ? pages.map(i => i + 1) : Array.from({ length: d.page_count || 1 }, (_, i) => i + 1), order: idx };
  });
  m.items.forEach(it => { it.order = m.items.indexOf(it); });
  return m.items;
}
function normalizeMergeSelection(m) {
  if (!(m.removedIds instanceof Set)) m.removedIds = new Set(m.removedIds || []);
  if (!(m.checkedDocs instanceof Set)) m.checkedDocs = new Set(m.checkedDocs || []);
  m.removedIds = new Set(Array.from(m.removedIds).filter(id => state.docs.some(d => d.id === id)));
  const visible = state.docs.filter(d => !m.removedIds.has(d.id));
  m.checkedDocs = new Set(Array.from(m.checkedDocs).filter(id => visible.some(d => d.id === id)));
  const d = docById(m.activeId);
  if (!d || m.removedIds.has(m.activeId)) { m.activeId = visible[0] ? visible[0].id : ''; m.picked = new Set(); m.anchor = null; }
  const active = docById(m.activeId);
  if (!active) { m.items = []; m.picked = new Set(); m.selected = new Set(); return; }
  const limit = (active.pages || []).length || active.page_count || 1;
  m.picked = new Set(Array.from(m.picked || []).filter(i => Number.isInteger(i) && i >= 0 && i < limit));
  m.selected = new Set(Array.from(m.selected || []).filter(k => m.items.some(it => it.key === k)));
}
function mergePreviewInfo() {
  const items = ensureMergeItems(state.merge), sizes = { small: 84, medium: 128, large: 182 }, h = { small: 112, medium: 166, large: 224 };
  const mode = state.merge.libSize >= 160 ? 'large' : state.merge.libSize <= 105 ? 'small' : 'medium';
  const seqMode = state.merge.seqSize >= 184 ? 'large' : state.merge.seqSize <= 124 ? 'small' : 'medium';
  return { sizes, h, mode, w: sizes[mode], th: h[mode] || 128, seqW: sizes[seqMode], seqH: h[seqMode] || 150 };
}
function mergeSourceThumb(d, i, checked) {
  const ci = mergePreviewInfo();
  return `<div class="lib-thumb ${checked ? 'checked' : ''}" data-action="merge-thumb" data-index="${i}" style="width:${ci.w}px"><div class="lib-img-wrap" style="height:${ci.th}px"><img loading="lazy" src="/api/docs/${d.id}/thumb/${i}?r=${encodeURIComponent(d._rev || d.updated_at)}" alt="第 ${i + 1} 页"><span class="lib-check">${checked ? ico('check',15) : ''}</span></div><div class="lib-cap"><span>第 ${i + 1} 页</span>${checked ? '<span class="lib-added">已选</span>' : ''}</div></div>`;
}
function seqThumb(it, index, selected, ci) {
  const rev = encodeURIComponent(it._rev || '');
  return `<div class="seq-item ${selected ? 'selected' : ''}" data-key="${it.key}" data-action="merge-seq-click" data-index="${index}" draggable="true" style="width:${ci.seqW}px"><span class="seq-no">${String(index + 1).padStart(2,'0')}</span><div class="seq-thumb" style="height:${ci.seqH}px"><img loading="lazy" src="/api/docs/${it.doc_id}/thumb/${it.page}?r=${rev}" alt="${esc(it.title)} · 第 ${it.page + 1} 页" draggable="false"><span class="seq-grip" title="拖动调整页序">⠿</span><button class="seq-del" data-action="merge-remove-one" data-key="${it.key}" title="从最终顺序移除">${ico('close',13)}</button></div><div class="seq-cap"><div class="seq-fname" title="${esc(it.title)}">${esc(it.title)}</div><div class="seq-page">第 ${it.pageLabels?.[it.page] || it.page + 1} 页 <span>·</span> ${esc(it.doc_id.slice(0,4))}</div></div></div>`;
}
function renderMergeView() {
  const el = $('#view-merge'), m = state.merge, ci = mergePreviewInfo();
  updateMergeActive(); const items = ensureMergeItems(m); normalizeMergeSelection(m);
  const d = docById(m.activeId), pages = d ? ((d.pages || []).map(p => p.index).length ? d.pages.map(p => p.index) : Array.from({ length: d.page_count || 1 }, (_, i) => i)) : [];
  const total = items.length, seqDocs = new Set(items.map(it => it.doc_id)), duplicates = total - seqDocs.size;
  const docItems = state.docs.map(x => {
    const n = items.filter(it => it.doc_id === x.id).length;
    return `<option value="${x.id}" ${x.id === m.activeId ? 'selected' : ''}>${esc(x.title)}${n ? ` · 已加入 ${n} 页` : ''}</option>`;
  }).join('');
  const pageHTML = d ? pages.map(i => mergeSourceThumb(d, i, m.picked.has(i))).join('') : '';
  const seqHTML = items.map((it, idx) => seqThumb(it, idx, m.selected.has(it.key), ci)).join('');
  el.innerHTML = `<div class="mgr-head"><div><div class="eyebrow">ASSEMBLY WORKBENCH</div><h1>多文档合并组装</h1><p>把多个文件拖到这里；先选来源页面，再在右侧自由拖动排序。每个文件、每一页都保持独立可控。</p></div><div class="merge-guide"><span class="guide-step"><b>01</b> 添加文件</span><span class="guide-line"></span><span class="guide-step"><b>02</b> 选择页面</span><span class="guide-line"></span><span class="guide-step"><b>03</b> 拖拽排顺序</span><span class="guide-line"></span><span class="guide-step accent"><b>04</b> 生成文档</span></div></div>
    <div class="merge-titlebar"><label for="mergeTitle">合并后的文档名称</label><input id="mergeTitle" class="input" maxlength="80" value="${esc(m.title || '合并文档')}" placeholder="输入新文档名称"><span class="muted">新文档会另存为一个独立版本，来源文件保持不变。</span></div>
    <div class="merge-grid">
      <aside class="merge-library"><div class="mg-col-head"><div><h3>来源文档</h3><span class="muted">选择要抽取页面的文件</span></div><button class="btn primary sm" data-action="merge-open-files">${ico('plus',15)} 添加文档</button></div><div class="lib-actions"><button class="btn xs" data-action="merge-open-folder">${ico('folder',13)} 文件夹</button><button class="btn xs" data-action="merge-open-task">${ico('plus',13)} 新建空文档</button><span class="spacer"></span><button class="mini-link" data-action="set-tab" data-tab="read">阅读当前文档 →</button></div><div class="lib-list">${state.docs.length ? `<select id="mergeDocSelect" class="input lib-select" aria-label="选择来源文档">${docItems}</select>` : '<div class="lib-empty">还没有文档</div>'}</div><div class="lib-doc-info">${d ? `<div class="lib-doc-cover"><img src="/api/docs/${d.id}/thumb/0?r=${encodeURIComponent(d._rev || d.updated_at)}" alt=""></div><div class="lib-doc-meta"><div class="lib-doc-title">${esc(d.title)}</div><span>${d.page_count} 页 · v${d.current_version || 1}</span></div><button class="btn xs" data-action="open-doc" data-id="${d.id}">阅读</button>` : '<span class="muted">添加文档后可在这里选择来源页</span>'}</div></aside>
      <main class="merge-pages"><div class="mg-col-head"><div><h3>${d ? esc(d.title) : '页面选择'}</h3><span class="muted">${d ? `共 ${pages.length} 页；可单选、多选或间隔选择` : '请先添加或选择文档'}</span></div>${d ? `<div class="sel-status">已选 <b>${m.picked.size}</b> 页</div>` : ''}</div>
        <div class="pick-toolbar"><div class="tool-group"><button class="btn xs" data-action="merge-pick-none" ${disabledIf(!d)}>清空</button><button class="btn xs" data-action="merge-pick-all">全选</button><button class="btn xs" data-action="merge-pick-odd">奇数页</button><button class="btn xs" data-action="merge-pick-even">偶数页</button></div><div class="tool-group"><span class="tool-label">${ico('layers',13)} 缩略图缩放</span><input id="libSizeSlider" class="range" type="range" min="84" max="182" step="8" value="${m.libSize}" aria-label="来源缩略图大小"></div></div>
        <div class="pick-lab">${ico('info',14)} 单击页面即可选择或取消；选好后点「加入顺序」。添加文档默认只预选第 1 页，其余由你决定。</div>
        <div class="pick-grid-scroll" id="pickGrid">${pageHTML ? `<div class="pick-grid" style="grid-template-columns:repeat(auto-fill,minmax(${ci.w}px,1fr))">${pageHTML}</div>` : `<div class="empty-state compact"><div class="big-ico">${ico('image',27)}</div><h3>把 PDF 或其他文档拖到合并台</h3><p>也可以点左上角「添加文档」。支持一次拖入多个文件；Word、Excel、PPT、CAD、图片等会在添加时自动转换为 PDF。</p><button class="btn" data-action="merge-open-files">${ico('folder',14)} 添加文档</button></div>`}</div>
        <div class="pick-footer"><span>${d ? `当前文件第 ${pages.length} 页可挑选` : '来源页面会出现在这里'}</span><button class="btn accent" data-action="merge-add-picked" ${disabledIf(!m.picked.size)}>${ico('plus',15)} 加入右侧顺序（${m.picked.size}）</button></div>
      </main>
      <section class="merge-sequence"><div class="mg-col-head"><div><h3>最终页序</h3><span class="muted">拖动缩略图，排列每一页的位置</span></div><button class="btn xs ghost-danger" data-action="merge-clear-seq" ${disabledIf(!total)}>清空</button></div>
        <div class="seq-summary"><div class="seq-stat"><b>${total}</b><span>总计页面</span></div><div class="seq-stat"><b>${seqDocs.size}</b><span>来源文档</span></div><div class="seq-stat"><b>${duplicates}</b><span>重复页 ${duplicates ? '<i class="ok-dot">保持</i>' : ''}</span></div></div>
        <div class="seq-toolbar"><div class="tool-group"><button class="btn xs" data-action="merge-seq-all">全选</button><button class="btn xs" data-action="merge-seq-duplicate" ${disabledIf(!m.selected.size)}>复制选中</button><button class="btn xs ghost-danger" data-action="merge-remove-selected" ${disabledIf(!m.selected.size)}>移除</button></div><div class="tool-group"><span class="tool-label">${ico('layers',13)} 缩略图缩放</span><input id="seqSizeSlider" class="range" type="range" min="112" max="210" step="8" value="${m.seqSize}" aria-label="最终页序缩略图大小"></div></div>
        <div id="seqDrop" class="sequence-drop" data-dropzone="seq">${seqHTML ? `<div class="seq-grid">${seqHTML}</div><div class="seq-tail">${ico('move',14)} 拖到任意两项之间即可重排；复制出来的页可再次移动</div>` : `<div class="seq-empty"><div class="seq-empty-art">${ico('layers',29)}</div><b>最终页序还是空的</b><span>先在左侧挑页，再点「加入右侧顺序」</span><button class="btn xs primary" data-action="merge-add-picked" ${disabledIf(!m.picked.size)}>${ico('plus',12)} 加入当前已选页面</button></div>`}</div>
        <div class="seq-footer"><div class="seq-hint">${ico('move',14)} <span>页面可以来自同一文件多次；拖拽即可重排</span></div><button class="btn accent big-wide" data-action="merge-generate" ${disabledIf(!total)}>${ico('merge',17)} 生成合并文档（${total} 页）</button></div>
      </section>
    </div>`;
}
function mergeAddPicked() {
  const m = state.merge; normalizeMergeSelection(m); const d = docById(m.activeId);
  if (!d || !m.picked.size) { toast('请先选择要加入的页面', 'error'); return false; }
  Array.from(m.picked).sort((a,b)=>a-b).forEach(p => { m.items.push({ key: uid(), doc_id: d.id, page: p, page_count: d.page_count, title: d.title, _rev: d._rev || d.updated_at, order: m.items.length }); });
  m.picked.clear(); m.selected.clear(); toast(`已加入 ${m.items.length ? '所选' : ''}页面，可拖动调整顺序`); renderMergeView(); return true;
}
function mergeReorder(dragKey, targetKey, place = 'before', copy = false) {
  const m = state.merge, items = m.items, from = items.findIndex(it => it.key === dragKey); if (from < 0) return false;
  const source = items[from], clone = copy ? { ...source, key: uid() } : source;
  if (copy) { const ti = targetKey ? items.findIndex(it => it.key === targetKey) : items.length - 1; const pos = ti < 0 ? items.length : place === 'after' ? ti + 1 : ti; items.splice(pos, 0, clone); }
  else {
    if (dragKey === targetKey) return false;
    const [moved] = items.splice(from, 1); let idx = targetKey ? items.findIndex(it => it.key === targetKey) : (place === 'after' ? items.length : 0);
    if (idx < 0) idx = place === 'after' ? items.length : 0; if (place === 'after') idx += 1; items.splice(idx, 0, moved);
  }
  items.forEach((it, i) => it.order = i); return true;
}
async function mergeGenerate() {
  const m = state.merge, items = ensureMergeItems(m); if (!items.length) { toast('最终页序为空，请先选择页面', 'error'); return; }
  try {
    const res = await withBusy('正在按最终页序拼合文档…', () => api('/api/merge', { method: 'POST', body: { title: m.title.trim() || '合并文档', items: items.map(it => ({ doc_id: it.doc_id, page: it.page })) } }));
    putDoc(res.document); toast(`已生成「${res.document.title}」，保存 v001 并打开`);
    if (state.tab === 'merge') { m.step = 2; }
    if (state.tab === 'merge') { adoptDoc(res.document); switchTab('read'); }
  } catch (err) { fail(err); }
}

/* ───────────── conversion ───────────── */
function defaultTarget(format) {
  if (!state.doc) return '';
  const title = state.doc.title.replace(/\.[^.]+$/, '');
  if (['png','jpg','jpeg'].includes(format)) return `C:\\Users\\Public\\Documents\\MohPDF\\exports\\${title}-${format}`;
  return `C:\\Users\\Public\\Documents\\MohPDF\\exports\\${title}.${format}`;
}
function renderConvertView() {
  const el = $('#view-convert'), d = state.doc, x = state.export, exts = state.importExt.length ? state.importExt : ['pdf','docx','xlsx','pptx','rtf','odt','ods','odp','txt','md','html','htm','png','jpg','jpeg','webp','bmp','tif','tiff'];
  const fmtLabel = ex => ({ pdf:'PDF 文档', docx:'Word 文档', xlsx:'Excel 工作簿', pptx:'PowerPoint 演示', csv:'CSV 数据', txt:'纯文本', md:'Markdown', html:'HTML 网页', rtf:'RTF 富文本', odt:'OpenDocument 文本', ods:'OpenDocument 表格', odp:'OpenDocument 演示', png:'PNG 图片', jpg:'JPEG 图片', jpeg:'JPEG 图片', webp:'WebP 图片', bmp:'BMP 图片', tiff:'TIFF 图片', tif:'TIFF 图片', svg:'SVG 矢量图', dxf:'CAD DXF', dwg:'CAD DWG' }[ex] || ex.toUpperCase() + ' 文件');
  const groups = { '文档': ['pdf','docx','xlsx','pptx','md','html','txt','csv'], '富文本与演示': ['rtf','odt','ods','odp'], '图片': ['png','jpg','jpeg','webp','bmp','tif','tiff'], 'CAD 与矢量': ['dxf','dwg','svg'] };
  const fmtHTML = Object.entries(groups).map(([g, list]) => `<div class="fmt-group"><h4>${g}</h4><div class="fmt-grid">${list.map(f => `<button class="fmt-btn ${x.format === f ? 'active' : ''}" data-action="export-pick" data-format="${f}" title="导出为 ${esc(fmtLabel(f))}"><span class="fmt-ext">${f.toUpperCase()}</span><span class="fmt-name">${esc(fmtLabel(f))}</span>${x.format === f ? `<span class="fmt-check">${ico('check',13)}</span>` : ''}</button>`).join('')}</div></div>`).join('');
  el.innerHTML = `<div class="convert-wrap"><div class="mgr-head"><div><div class="eyebrow">CURRENT DOCUMENT → ANY FORMAT</div><h1>格式转换</h1><p>转换对象就是当前阅读的这份文档。先选目标格式，再按需要指定页码、DPI 或输出文件夹。</p></div><div class="convert-doc-chip">${d ? `${ico('file',16)} <b>${esc(d.title)}</b><span>${d.page_count} 页 · 当前 v${d.current_version}</span><span class="pill ${d.dirty ? 'warn' : 'ok'}">${d.dirty ? '含未保存修改' : '已保存'}</span>` : `${ico('info',16)} 尚未打开文档`}</div></div>
    ${!d ? `<div class="empty-state"><div class="big-ico">${ico('export',30)}</div><h2>先打开一份当前文档</h2><p>打开后，下面所有导出格式都会直接作用于它。也可以让外部 Office、CAD、图片先转成 PDF 并自动打开。</p><button class="btn primary" data-action="open-file">${ico('folder',16)} 打开 PDF 或由文件转换</button></div>` : `
    <div class="convert-grid"><section class="convert-main"><div class="sheet-head"><h3><span class="step-no">01</span> 把当前文档导出为</h3><span class="muted">${ico('export',14)} 输出另存，不覆盖当前工作副本</span></div><div class="sheet-body"><div class="format-matrix">${fmtHTML}</div><div class="export-options"><div class="field"><label>${x.format === 'csv' || x.format === 'xlsx' ? '工作表 / 表格范围' : '导出页码'} <small>留空 = 全部页${x.format === 'csv' ? '；可写工作表序号如 1 或页范围' : ''}</small></label><input id="exportPages" class="input" value="${esc(x.pages)}" placeholder="${x.format === 'csv' ? '全部表格；或 1' : '例如 1-3,5 或留空'}"></div><div class="field"><label>输出格式</label><input class="input readonly" value="${esc(fmtLabel(x.format))}（.${esc(x.format)}）" readonly></div><div class="field"><label>图像 DPI <small>仅 PNG / JPG / TIFF 等图片导出生效</small></label><select id="exportDpi" class="input"><option value="72" ${x.dpi === 72 ? 'selected' : ''}>72 · 屏幕预览</option><option value="150" ${x.dpi === 150 ? 'selected' : ''}>150 · 日常使用</option><option value="200" ${x.dpi === 200 ? 'selected' : ''}>200 · 清晰打印</option><option value="300" ${x.dpi === 300 ? 'selected' : ''}>300 · 印刷级</option></select></div></div><div class="field target-field"><label>保存到 <small>可直接改路径；选文件夹按钮可重新指定</small></label><div class="path-row"><input id="exportTarget" class="input mono" value="${esc(x.target || defaultTarget(x.format))}" placeholder="输出文件的完整路径"><button class="btn sm" data-action="export-pick-target">${ico('folder',14)} 选择文件位置</button></div></div><div class="export-actions"><button class="btn primary lg" data-action="export-run">${ico('export',17)} 转换并导出 ${x.format.toUpperCase()}</button><button class="btn lg" data-action="export-open-folder">${ico('folder',16)} 打开输出文件夹</button><span class="muted small">${x.format === 'docx' || x.format === 'pptx' || x.format === 'xlsx' ? '保留可编辑结构；复杂版式与扫描件建议先 OCR。' : '导出完成后会显示文件大小与结果。'}</span></div>${x.error ? `<div class="error-box export-result">${ico('info',17)} <div><b>导出未完成</b><span>${esc(x.error)}</span></div></div>` : ''}${x.result ? `<div class="print-result success export-result"><div class="print-result-title">${ico('check',16)} 已导出 ${esc(x.format.toUpperCase())}${x.result.size ? ` · ${fmtBytes(x.result.size)}` : ''}</div><div class="mono path-inline">${esc(x.result.output || x.result.target || x.target || '')}</div><div class="muted small mt8">当前阅读文档保持不变；可继续导出其他格式，或打开输出位置查看成品。</div></div>` : ''}</div>
      <div class="convert-secondary"><div class="sheet-head"><h3><span class="step-no">02</span> 当前文档写回与识别</h3></div><div class="secondary-actions"><button class="secondary-card" data-action="run-ocr">${ico('scan',23)}<div><b>OCR 识别</b><span>把扫描页的文字写回当前 PDF，生成新的可搜索工作副本</span></div>${ico('arrowRight',17)}</button><button class="secondary-card" data-action="save-as">${ico('save',23)}<div><b>保存当前文档的新版本</b><span>多版本留存，可在版本管理里恢复任意已保存版本</span></div>${ico('arrowRight',17)}</button><button class="secondary-card" data-action="open-print">${ico('print',23)}<div><b>打印当前文档</b><span>按页范围、份数和本机打印机出纸，或先保存打印快照</span></div>${ico('arrowRight',17)}</button><button class="secondary-card" data-action="set-tab" data-tab="compare">${ico('compare',23)}<div><b>对比旧版</b><span>把差异标在旧文档上，生成可打开、可保存、可打印的标注 PDF</span></div>${ico('arrowRight',17)}</button></div></div>
    </section><aside class="convert-aside"><div class="aside-card upload-card"><div class="aside-kicker">${ico('upload',14)} FILE → PDF</div><h3>其他文件转成 PDF</h3><p>可把 Office、CAD、图片、文本等文件拖到下方，转换完成后自动成为当前文档并进入阅读。</p><div id="importDrop" class="import-drop"><div class="drop-ico">${ico('upload',25)}</div><b>拖入一个或多个文件</b><span>或点击选择，批处理时按文件顺序处理</span><button class="btn primary sm" data-action="convert-import">${ico('folder',14)} 选择本机文件</button><div class="ext-cloud">${exts.slice(0,24).map(e => `<span>${esc(e.toUpperCase())}</span>`).join('')}</div></div></div><div class="aside-card"><h3>转换能力说明</h3><ul class="check-list"><li><b>版式文档 → PDF</b><span>Word、Excel、PPT、ODT、RTF、HTML、文本、Markdown 等；由本地 LibreOffice / 内置排版引擎处理。</span></li><li><b>CAD → PDF</b><span>DXF 直接保留矢量线条；DWG 经 LibreDWG 转为 DXF 后输出。</span></li><li><b>图片 → PDF</b><span>PNG、JPEG、WebP、BMP、TIFF 等按页合成，可继续合并、旋转、OCR。</span></li><li><b>PDF → 多格式</b><span>输出 Word、Excel、PPT、图片、文本、Markdown、HTML、CSV 等；扫描版先 OCR 效果更好。</span></li></ul></div></aside></div>`}</div>`;
}
function getExportTarget() {
  const x = state.export, input = $('#exportTarget'), fmt = x.format === 'jpeg' ? 'jpg' : x.format;
  let target = (input && input.value.trim()) || x.target || '';
  if (!target) throw new Error('请填写输出路径'); target = target.replace(/^"|"$/g, '');
  const base = target.split(/[\\/]/).pop() || '';
  if (['png','jpg','jpeg'].includes(fmt)) return target.replace(/[\\/]$/, '');
  if (!/\.[a-zA-Z0-9]+$/.test(base)) target = target + '.' + fmt;
  return target;
}
async function exportRun() {
  if (!state.doc) { toast('请先打开要转换的文档', 'error'); return; }
  let target; try { target = getExportTarget(); } catch (err) { fail(err); return; }
  const x = state.export; x.error = ''; x.result = null;
  try { const res = await withBusy(`正在把当前文档转换为 ${x.format.toUpperCase()}…`, () => api(`/api/docs/${state.doc.id}/export`, { method: 'POST', body: { format: x.format, target, pages: ($('#exportPages')?.value ?? x.pages).trim(), dpi: Number($('#exportDpi')?.value || x.dpi) || 150 } })); x.target = res.target || target; x.result = res; toast(`已导出 ${x.format.toUpperCase()}：${res.size ? fmtBytes(res.size) : '完成'}`); }
  catch (err) { x.error = err.message; fail(err); }
  if (state.tab === 'convert') renderConvertView();
}

/* ───────────── compare and annotate old version ───────────── */
function ensureCompareDefaults() {
  const c = state.compare; if (!state.docs.length) { c.oldId = ''; c.newId = ''; return; }
  const exists = id => state.docs.some(d => d.id === id);
  if (!exists(c.oldId)) c.oldId = state.docId || state.docs[0].id;
  if (!exists(c.newId) || c.newId === c.oldId) { const cand = state.docs.find(d => d.id !== c.oldId && d.current_version > (docById(c.oldId)?.current_version || 0)); c.newId = (cand || state.docs.find(d => d.id !== c.oldId) || {}).id || ''; }
}
function compareOptions(selected) {
  return state.docs.map(d => `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${esc(d.title)} · v${d.current_version}${d.dirty ? ' · 有未保存修改' : ''}${d.id === state.docId ? ' · 当前文档' : ''}</option>`).join('');
}
function renderCompareView() {
  const el = $('#view-compare'), c = state.compare, a = docById(c.oldId), b = docById(c.newId);
  ensureCompareDefaults(); const r = c.result;
  const colorOf = k => ({ deleted:'删除', modified:'修改', added:'新增', moved:'版式移动', layout:'版式移动', moved_block:'版式移动' }[k] || k || '详情');
  el.innerHTML = `<div class="compare-wrap"><div class="mgr-head"><div><div class="eyebrow">VERSION INTELLIGENCE</div><h1>文档对比 · 差异标在旧版</h1><p>把一份旧文档和另一份新文档逐页比较，再将全部差异叠加、标注到旧版上，形成独立的可批注旧版副本。</p></div><div class="compare-legend"><span><i style="background:#d84545"></i> 删除</span><span><i style="background:#d28a0e"></i> 修改</span><span><i style="background:#23816b"></i> 新增</span><span><i style="background:#6d71bd"></i> 移动</span></div></div>
    <div class="compare-grid"><section class="compare-main"><div class="compare-picker-card"><div class="pick-ver old"><div class="ver-label"><span class="ver-dot red"></span>旧版本 · A <small>差异会标注在这份文档的副本上</small></div><select id="compareOld" class="input">${compareOptions(c.oldId)}</select>${a ? `<div class="ver-desc"><b>${esc(a.title)}</b><span>${a.page_count} 页 · v${a.current_version} · ${fmtTime(a.updated_at)}</span></div>` : '<span class="muted">选择旧文档</span>'}</div><button class="swap-btn" data-action="compare-swap" title="互换新旧位置">${ico('refresh',18)}</button><div class="pick-ver new"><div class="ver-label"><span class="ver-dot green"></span>新版本 · B <small>只读取，不会被改写</small></div><select id="compareNew" class="input">${compareOptions(c.newId)}</select>${b ? `<div class="ver-desc"><b>${esc(b.title)}</b><span>${b.page_count} 页 · v${b.current_version} · ${fmtTime(b.updated_at)}</span></div>` : '<span class="muted">请选择另一份文档</span>'}</div></div><div class="compare-action-row"><button class="btn primary lg" data-action="compare-run" ${disabledIf(state.docs.length < 2)}>${ico('compare',17)} 开始对比并标注旧版</button><span class="muted small">${state.docs.length < 2 ? '至少需要两份文档；可以先另存一份新版本并修改，再回来比较。' : '输出：带差异标注的旧版 PDF + 差异报告；原文件不变。'}</span></div>
      ${c.error ? `<div class="error-box">${ico('info',17)} ${esc(c.error)}</div>` : ''}${r ? `<div class="compare-report"><div class="report-head"><div><div class="eyebrow">DIFF REPORT</div><h3>发现 <b>${r.total || 0}</b> 处差异，涉及 <b>${(r.changed_pages || []).length}</b> 页</h3><span class="muted">旧：${esc(r.old_title || a?.title || '')}　→　新：${esc(r.new_title || b?.title || '')}</span></div><div class="report-actions"><button class="btn primary" data-action="compare-open-annotated">${ico('file',16)} 打开标注版</button><button class="btn" data-action="compare-open-annotated" data-side="new">${ico('compare',16)} 打开新版</button></div></div><div class="diff-stats">${['deleted','modified','added','moved'].map(k => `<div class="diff-stat ${k}"><b>${r.summary?.[k] || 0}</b><span>${colorOf(k)}</span></div>`).join('')}</div>${r.annotated_path ? `<div class="annotated-path">${ico('shield',15)} 标注旧版已生成：<span class="mono">${esc(r.annotated_path)}</span>${r.annotated_doc ? `<span class="pill ok">工作台会话已建立</span>` : ''}</div>` : ''}<div class="diff-list">${(r.differences || []).length ? r.differences.map((it, idx) => `<div class="diff-row ${esc(it.kind || 'changed')}" data-action="open-diff" data-idx="${idx}"><span class="diff-page">P${(it.page || 0) + 1}</span><span class="diff-kind">${esc(colorOf(it.kind))}</span><span class="diff-text">${esc(it.detail || it.text || it.description || '页面内容发生变化')}</span>${it.bbox || it.rect ? `<span class="diff-loc">定位</span>` : ''}</div>`).join('') : '<div class="diff-empty">两份文档没有检测到文本或版式差异。</div>'}</div></div>` : `<div class="compare-empty-hint"><div class="hint-art">${ico('compare',36)}</div><h3>扫描后，旧版会变成一张差异地图</h3><p>红色删除 · 橙色修改 · 绿色新增 · 靛色移动。结果以独立标注 PDF 保存，原有旧版不被覆盖。</p><div class="hint-steps"><span><b>1</b> 选择旧版</span>${ico('arrowRight',13)}<span><b>2</b> 选择新版</span>${ico('arrowRight',13)}<span><b>3</b> 查看标注旧版</span></div></div>`}
    </section><aside class="compare-aside"><div class="aside-card"><div class="aside-kicker">${ico('info',14)} HOW IT WORKS</div><h3>差异是怎么标出来的</h3><ul class="check-list"><li><b>逐页提取文本块与位置</b><span>对齐文字块及版面坐标，识别改动、增删和位置变化。</span></li><li><b>旧文档上直接标注</b><span>旧版保留原貌，差异以颜色、边框和气泡写入副本；新版的独有页面附加到报告。</span></li><li><b>报告可继续编辑</b><span>标注版会作为当前文档的一个会话打开，可保存版本、打印、导出，或继续叠加说明文字。</span></li></ul></div><div class="aside-card"><h3>对比记录</h3><div class="meta-lines">已打开的文档：<b>${state.docs.length}</b> 份<br>最近对比：${r ? `<b>${r.total || 0}</b> 处差异 · ${fmtTime(r.created_at || new Date())}` : '尚无'}<br>标注策略：<b>旧文档保留 + 差异层副本</b></div></div></aside></div></div>`;
}
async function compareRun() {
  const c = state.compare; const oldSel = $('#compareOld'), newSel = $('#compareNew'); c.oldId = oldSel ? oldSel.value : c.oldId; c.newId = newSel ? newSel.value : c.newId;
  if (!c.oldId || !c.newId) { toast('请选择新旧两份文档', 'error'); return; } if (c.oldId === c.newId) { toast('旧版和新版需要是两份不同的文档', 'error'); return; }
  c.result = null; c.error = '';
  try {
    const res = await withBusy('正在逐页对比并把差异标注到旧版…', () => api('/api/compare', { method: 'POST', body: { old_id: c.oldId, new_id: c.newId } }));
    c.result = res; if (res.annotated_doc) putDoc(res.annotated_doc); if (res.document) putDoc(res.document);
    toast(`对比完成：发现 ${res.total || 0} 处差异，已生成标注旧版`);
  } catch (err) { c.error = err.message; fail(err); }
  if (state.tab === 'compare') renderCompareView();
}
function openDiffAt(index) {
  const it = state.compare.result?.differences?.[index]; if (!it) return;
  state.targetHighlight = { page: it.page || 0, bbox: it.bbox || it.rect || null }; switchTab('read'); goToPage(it.page || 0);
}
