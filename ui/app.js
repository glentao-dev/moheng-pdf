/* 墨衡 PDF 2.0 · 文档核心、阅读与页面编辑界面（无外部依赖） */
'use strict';

const ICONS = {
  folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  save:'<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8M8 21v-7h8v7"/>',
  print:'<path d="M7 8V3h10v5M7 18H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-3"/><path d="M7 14h10v7H7z"/><path d="M17.5 11h.01"/>',
  export:'<path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  shield:'<path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6z"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/>',
  upload:'<path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  file:'<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  text:'<path d="M5 5V3h14v2M12 3v18M8 21h8"/>',
  image:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/>',
  scan:'<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10M9 8h6M9 16h4"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  clipboard:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M8 10h8M8 14h8M8 18h5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  rotateR:'<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/>',
  rotateL:'<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  merge:'<path d="M6 3v5a4 4 0 0 0 4 4h8M6 21v-5a4 4 0 0 1 4-4h8M15 9l3 3-3 3"/>',
  compare:'<path d="M7 4H4v16h3M17 4h3v16h-3M9 9h6M9 15h6"/>',
  undo:'<path d="M9 7 4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6v2"/>',
  check:'<path d="m5 12 4.5 4.5L19 6.5"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  chevL:'<path d="m15 5-7 7 7 7"/>',
  chevR:'<path d="m9 5 7 7-7 7"/>',
  zoomIn:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M8 11h6M11 8v6"/>',
  zoomOut:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M8 11h6"/>',
  fit:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  path:'<path d="M9 18c-4 0-4-5 0-5h6c4 0 4-5 0-5"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="8" r="2"/>',
  new:'<path d="M14 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10z"/><path d="M14 3v7h7M12 12v6M9 15h6"/>',
  spark:'<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  move:'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
  refresh:'<path d="M20 6v5h-5M4 18v-5h5"/><path d="M6.5 8.5A7 7 0 0 1 19 11M4.9 13A7 7 0 0 0 17.5 15.5"/>',
  edit:'<path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10z"/><path d="m14 7 3 3"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  arrowRight:'<path d="M4 12h16m0 0-6-6m6 6-6 6"/>',
  arrowLeft:'<path d="M20 12H4m0 0 6-6m-6 6 6 6"/>',
  select:'<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/><path d="m10 9 6 3-2.8 1.2L12 16z"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  wand:'<path d="m4 20 11-11M13 5l1-3 1 3 3 1-3 1-1 3-1-3-3-1zM19 13l.7 2.3L22 16l-2.3.7L19 19l-.7-2.3L16 16l2.3-.7z"/>'
};
function ico(name, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.file}</svg>`;
}
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtBytes = n => { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; return (n / 1048576).toFixed(2) + ' MB'; };
const fmtTime = s => { if (!s) return ''; const d = new Date(s); if (isNaN(d)) return String(s).slice(0, 16); const p = x => String(x).padStart(2, '0'); return `${d.getMonth()+1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));

const state = {
  health: null, docs: [], docId: null, doc: null, tab: 'read', page: 0,
  zoom: 1, fit: true, layout: null, layoutKey: null, layoutSeq: 0,
  selected: new Set(), posMode: false, textPos: null, regionMode: false, editTextMode: false, versionTag: '2.0',
  formats: [], importExt: [], ocrPages: '', addDraft: '', addSize: 18, addColor: '#c4472d',
  export: { format: 'docx', pages: '', dpi: 150, folder: '', result: null, error: '' },
  merge: emptyMerge(), compare: { oldId: '', newId: '', result: null, error: '' },
  print: { printers: null, printer: '', copies: 1, pages: '', result: null, error: '', loading: false }, busy: 0
};
function emptyMerge() {
  return { activeId: '', title: '', step: 2, mode: 'multi', picked: new Set(), anchor: null, items: [], selected: new Set(), removedIds: new Set(), checkedDocs: new Set(), seqSize: 158, libSize: 122 };
}

/* HTTP / feedback / state */
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.raw !== undefined) { init.body = opts.raw; init.headers['Content-Type'] = 'application/octet-stream'; }
  else if (opts.body !== undefined) { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  let res;
  try { res = await fetch(path, init); } catch (err) { throw new Error('本地服务连接中断，请重新启动墨衡 PDF'); }
  const ct = res.headers.get('content-type') || '';
  let data;
  try { data = ct.includes('application/json') ? await res.json() : await res.text(); } catch (err) { throw new Error(`服务返回异常（${res.status}）`); }
  if (!res.ok || (data && data.ok === false)) throw new Error((data && data.error) || `请求失败（${res.status}）`);
  return data;
}
function toast(message, type = 'ok', ttl = 4200) {
  const el = document.createElement('div'); el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.innerHTML = `${ico(type === 'error' ? 'info' : 'check', 17)}<div class="toast-msg">${esc(message)}</div><button class="toast-x" aria-label="关闭">×</button>`;
  el.querySelector('.toast-x').onclick = () => el.remove();
  const tray = $('#toastRoot');
  // Keep the manuscript visible during rapid operations; the newest three
  // messages matter most and older ones have already served their purpose.
  while (tray.children.length >= 3) tray.firstElementChild.remove();
  tray.appendChild(el);
  setTimeout(() => { if (el.isConnected) { el.classList.add('out'); setTimeout(() => el.remove(), 240); } }, ttl);
}
function fail(err) { toast(err && err.message ? err.message : String(err), 'error', 6500); }
function busyShow(text) { state.busy++; $('#busyText').textContent = text || '正在处理当前文档…'; $('#busy').hidden = false; renderStatus(); }
function busyHide() { state.busy = Math.max(0, state.busy - 1); if (!state.busy) $('#busy').hidden = true; renderStatus(); }
async function withBusy(text, fn) { busyShow(text); try { return await fn(); } finally { busyHide(); } }
function docById(id) { return state.docs.find(d => d.id === id) || (state.doc && state.doc.id === id ? state.doc : null); }
function touch(doc) { if (doc) doc._rev = String(Date.now()) + '-' + Math.random().toString(16).slice(2, 6); return doc; }
function putDoc(info) {
  if (!info) return;
  if (!info.id) info.id = info.doc_id || '';
  touch(info); const idx = state.docs.findIndex(d => d.id === info.id);
  if (idx >= 0) state.docs.splice(idx, 1, info); else state.docs.unshift(info);
  if (info.id === state.docId) state.doc = info;
}
function refresh(keepSelection = false) {
  if (!state.doc) return;
  state.page = clamp(state.page, 0, Math.max(0, state.doc.page_count - 1));
  if (!keepSelection) state.selected.clear();
  state.layout = null; state.layoutKey = null;
}
function acceptInfo(info, keepSelection = false) {
  if (!info) return;
  if (info.id !== state.docId) { state.docId = info.id; state.page = 0; updateMergeActive(); }
  putDoc(info); state.doc = info; refresh(keepSelection); renderAll();
}
function adoptDoc(info, opts = {}) {
  state.docId = info.id; state.page = opts.page || 0; state.fit = true; state.zoom = 1;
  state.selected.clear(); state.posMode = false; state.textPos = null; state.regionMode = false; state.editTextMode = false; state.layout = null; state.layoutKey = null;
  putDoc(info); state.doc = info; updateMergeActive(); renderAll();
}
async function reloadDocs(keepActive = true) {
  const res = await api('/api/docs'); state.docs = res.docs || [];
  if (state.docId) {
    const found = state.docs.find(d => d.id === state.docId);
    if (found) { if (!found._rev) touch(found); state.doc = found; } else if (!keepActive) { state.docId = null; state.doc = null; }
  }
  updateMergeActive();
}
function updateMergeActive() {
  const m = state.merge;
  if (!state.docs.length) { m.activeId = ''; m.items = m.items.filter(x => docById(x.doc_id)); return; }
  if (!m.activeId || !state.docs.some(d => d.id === m.activeId)) { m.activeId = state.docId || state.docs[0].id; m.picked.clear(); m.anchor = null; }
}

/* top / ribbon / status */
function switchTab(tab) {
  if (!['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].includes(tab)) return;
  if (state.tab === 'pages' && tab !== 'pages') { state.posMode = false; state.textPos = null; }
  state.tab = tab;
  if (tab === 'merge') updateMergeActive();
  if (tab === 'compare') ensureCompareDefaults();
  ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => $('#view-' + t).classList.toggle('active', tab === t));
  renderAll();
}
function renderTop() { $$('.top-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab)); $('#versionTag').textContent = state.versionTag; }
function disabledIf(cond) { return cond ? 'disabled' : ''; }
function renderRibbon() {
  const d = state.doc; let h = '';
  if (state.tab === 'read') {
    if (!d) h = `<div class="rib-group"><button class="rib-btn accent" data-action="open-file">${ico('folder')}<span>打开文档</span></button><button class="rib-btn" data-action="open-path">${ico('path')}<span>本机路径</span></button><button class="rib-btn" data-action="new-blank">${ico('new')}<span>新建空白</span></button></div><div class="rib-sep"></div><div class="ribbon-note">${ico('info',15)}&nbsp;打开一个 PDF 后，阅读、选字、编辑、OCR、打印与导出都围绕当前文档展开</div>`;
    else {
      const scanned = state.layout && state.layoutKey && !state.layout.has_text;
    h = `<div class="rib-group"><button class="rib-btn primary" data-action="focus-select">${ico('select')}<span>选字复制</span></button><button class="rib-btn" data-action="copy-page" title="复制本页；有表格时写入 HTML+TSV 保真格式"><span>${ico('copy')}</span><span>复制本页</span></button><button class="rib-btn" data-action="copy-all" title="复制全文；包含表格时保持行列结构"><span>${ico('clipboard')}</span><span>复制全文</span></button><button class="rib-btn ${state.regionMode ? 'active' : ''}" data-action="copy-region-start" title="框选页面区域：有表格则保真复制表格，否则复制高清图片"><span>${ico('select')}</span><span>框选复制</span></button><button class="rib-btn ${state.editTextMode ? 'active' : ''}" data-action="edit-text-start" title="点击页面上的文字直接修改；写入工作副本可撤销"><span>${ico('edit')}</span><span>修改文字</span></button><button class="rib-btn" data-action="start-add-text">${ico('text')}<span>添加文字</span></button><button class="rib-btn ${state.typingMode ? 'active' : ''}" data-action="type-text-start" title="在页面上落点后直接键入文字：字体族、字号、颜色、粗体、下划线、方向与对齐"><span>${ico('text')}</span><span>打字</span></button><button class="rib-btn ${state.hlMode ? 'active' : ''}" data-action="highlight-start" title="在页面上拖拽框选区域并标亮（高亮 / 下划线 / 删除线）"><span>${ico('wand')}</span><span>标亮</span></button><button class="rib-btn ${state.objMode ? 'active' : ''}" data-action="object-edit-start" title="点选页面上的图片、矢量图形或文本块：删除 / 移动 / 复制 / 替换"><span>${ico('layers')}</span><span>编辑对象</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="page-setup-open" data-section="insert" title="在当前文档中插入 PDF / OFD / Office / 图片等文件">${ico('upload')}<span>插入</span></button><button class="rib-btn" data-action="page-setup-open" data-section="numbers" title="页面设置：页码、页眉页脚、水印、背景、页面大小、裁剪、逆序穿插">${ico('fit')}<span>页面设置</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn ${scanned ? 'accent' : 'teal'}" data-action="run-ocr">${ico('scan')}<span>OCR 识别</span></button><button class="rib-btn" data-action="quick-export" data-format="docx">${ico('file')}<span>导出 Word</span></button><button class="rib-btn" data-action="quick-export" data-format="png">${ico('image')}<span>导出图片</span></button><button class="rib-btn" data-action="set-tab" data-tab="convert">${ico('export')}<span>全部格式</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="save-quick">${ico('save')}<span>保存版本</span></button><button class="rib-btn" data-action="save-as">${ico('file')}<span>另存为</span></button><button class="rib-btn" data-action="undo" ${disabledIf(!d.can_undo)}>${ico('undo')}<span>撤销</span></button><button class="rib-btn" data-action="open-print">${ico('print')}<span>打印</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('shield',15)}&nbsp;当前文档 · <b>${d.page_count} 页</b> · 表格复制保真 · 修改只写入工作副本</div>`;
    }
  } else if (state.tab === 'pages') {
    if (!d) h = `<div class="rib-group"><button class="rib-btn accent" data-action="open-file">${ico('folder')}<span>打开文档</span></button></div><div class="ribbon-note">打开文档后可选择单页或多页，再旋转、复制、删除、重排或叠加文字</div>`;
    else {
      const sel = state.selected.size > 0 ? state.selected.size : 1;
      h = `<div class="rib-group"><button class="rib-btn ${state.posMode ? 'active' : 'primary'}" data-action="start-add-text">${ico('text')}<span>叠加文字</span></button><button class="rib-btn small" data-action="rotate-left">${ico('rotateL')}<span>左旋 90°</span></button><button class="rib-btn small" data-action="rotate-right">${ico('rotateR')}<span>右旋 90°</span></button><button class="rib-btn small" data-action="duplicate-pages">${ico('copy')}<span>复制页</span></button><button class="rib-btn small danger" data-action="delete-pages">${ico('trash')}<span>删除页</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="insert-blank">${ico('plus')}<span>插入空白</span></button><button class="rib-btn" data-action="insert-files-start" title="插入 PDF / OFD / Office / 图片等文件"><span>${ico('upload')}</span><span>插入文件</span></button><button class="rib-btn" data-action="extract-pages">${ico('export')}<span>提取所选</span></button><button class="rib-btn" data-action="move-page-up">${ico('arrowLeft')}<span>前移一页</span></button><button class="rib-btn" data-action="move-page-down">${ico('arrowRight')}<span>后移一页</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="page-setup-open" data-section="numbers">${ico('text')}<span>页码</span></button><button class="rib-btn" data-action="page-setup-open" data-section="header">${ico('text')}<span>页眉页脚</span></button><button class="rib-btn" data-action="page-setup-open" data-section="watermark">${ico('shield')}<span>水印</span></button><button class="rib-btn" data-action="page-setup-open" data-section="background">${ico('image')}<span>背景</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="page-setup-open" data-section="size">${ico('fit')}<span>页面大小</span></button><button class="rib-btn" data-action="page-setup-open" data-section="crop">${ico('select')}<span>裁剪</span></button><button class="rib-btn" data-action="page-setup-open" data-section="order">${ico('move')}<span>逆序/穿插</span></button><button class="rib-btn teal" data-action="page-setup-open" data-section="numbers" title="页面设置：页码、页眉页脚、水印、背景、页面大小、裁剪、逆序穿插、插入文件">${ico('edit')}<span>页面设置</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="undo" ${disabledIf(!d.can_undo)}>${ico('undo')}<span>撤销</span></button><button class="rib-btn" data-action="save-quick">${ico('save')}<span>保存版本</span></button><button class="rib-btn teal" data-action="set-tab" data-tab="merge">${ico('merge')}<span>合并组装</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('move',15)}&nbsp;当前选中 <b>${sel} 页</b> · 拖动左侧缩略图可直接重排</div>`;
    }
  } else if (state.tab === 'merge') {
    const m = state.merge;
    h = `<div class="rib-group"><button class="rib-btn primary" data-action="merge-open-files">${ico('folder')}<span>添加文档</span></button><button class="rib-btn" data-action="merge-pick-all">${ico('check')}<span>选择全部页</span></button><button class="rib-btn" data-action="merge-add-picked" ${disabledIf(!m.picked.size)}>${ico('plus')}<span>加入顺序</span>${m.picked.size ? `<span class="rib-badge">${m.picked.size}</span>` : ''}</button><button class="rib-btn danger" data-action="merge-clear-seq" ${disabledIf(!m.items.length)} title="清空最终页序；来源文档和已选页保留">${ico('close')}<span>清空页序</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn accent" data-action="merge-generate" ${disabledIf(!m.items.length)}>${ico('merge')}<span>生成合并文档</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('layers',15)}&nbsp;先选来源页加入右侧顺序；右键来源或页面可移除，清空来源只整理组装台</div>`;
  } else if (state.tab === 'convert') {
    h = `<div class="rib-group"><button class="rib-btn accent" data-action="export-run" ${disabledIf(!d)}>${ico('export')}<span>转换当前文档</span></button><button class="rib-btn teal" data-action="convert-import">${ico('upload')}<span>Office/CAD/图片转PDF</span></button><button class="rib-btn" data-action="batch-center-open">${ico('layers')}<span>批量处理中心</span></button><button class="rib-btn" data-action="open-exports">${ico('folder')}<span>打开导出目录</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-action="set-tab" data-tab="read">${ico('arrowLeft')}<span>返回阅读</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('shield',15)}&nbsp;转换对象始终是当前文档的最新工作副本</div>`;
  } else if (state.tab === 'ebooks') {
    h = `<div class="rib-group"><button class="rib-btn accent" data-ext="ebook-import">${ico('upload')}<span>导入电子书</span></button><button class="rib-btn primary" data-ext="ebook-path-open">${ico('path')}<span>本机路径</span></button><button class="rib-btn" data-ext="ebook-library">${ico('layers')}<span>回到书架</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-ext="ebook-prev">${ico('arrowLeft')}<span>上一章</span></button><button class="rib-btn" data-ext="ebook-next">${ico('arrowRight')}<span>下一章</span></button><button class="rib-btn" data-ext="ebook-bookmark">${ico('check')}<span>书签</span></button><button class="rib-btn" data-ext="ebook-copy">${ico('copy')}<span>复制本章</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('shield',15)}&nbsp;本地书库 · EPUB / MOBI / AZW3 / FB2 / TXT / Markdown / CBZ</div>`;
  } else if (state.tab === 'tools') {
    h = `<div class="rib-group"><button class="rib-btn accent" data-ext="tools-refresh">${ico('refresh')}<span>刷新状态</span></button><button class="rib-btn" data-ext="tools-clear-cache">${ico('trash')}<span>清理页缓存</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-ext="pdf-search-run">${ico('scan')}<span>全文搜索</span></button><button class="rib-btn" data-ext="pdf-number-run" ${disabledIf(!state.doc)}>${ico('text')}<span>写入页码</span></button><button class="rib-btn" data-ext="pdf-compress-run" ${disabledIf(!state.doc)}>${ico('layers')}<span>无损瘦身</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('info',15)}&nbsp;自适应调度 · 文档工具只作用于当前工作副本，可撤销</div>`;
  } else if (state.tab === 'compare') {
    h = `<div class="rib-group"><button class="rib-btn accent" data-action="compare-run" ${disabledIf(state.docs.length < 2)}>${ico('compare')}<span>开始对比并标注旧版</span></button><button class="rib-btn" data-action="compare-open-annotated" ${disabledIf(!(state.compare.result && state.compare.result.annotated_doc))}>${ico('file')}<span>打开标注版</span></button></div><div class="rib-sep"></div><div class="ribbon-note">${ico('info',15)}&nbsp;差异标在旧版上：删除 / 修改 / 新增 / 版式移动；新版原件保持不动</div>`;
  }
  $('#ribbon').innerHTML = h;
}
function renderStatus() {
  const d = state.doc;
  $('#statusText').textContent = state.busy ? '正在处理当前文档…' : (state.health ? '本地就绪 · 当前文档会话已连接 · 数据只保存在本机' : '正在连接本地文档引擎…');
  const sd = $('#statusDoc');
  if (!d) sd.innerHTML = state.docs.length ? `${state.docs.length} 个历史会话可在工作台重新打开` : '尚未打开文档';
  else sd.innerHTML = `<b>${esc(d.title)}</b>${d.dirty ? '<span class="dirty-tag">● 有未保存的工作副本</span>' : ' · 已保存'} <span class="muted">· ${d.page_count} 页</span>`;
  const pc = $('#pageControls'); if (!d) { pc.innerHTML = ''; return; }
  pc.innerHTML = `<button class="sc-btn" data-action="prev-page" title="上一页 (←)" ${disabledIf(state.page <= 0)}>${ico('chevL',15)}</button><input id="pageInput" class="page-input" value="${state.page + 1}" aria-label="当前页码"><span class="page-total">/ ${d.page_count}</span><button class="sc-btn" data-action="next-page" title="下一页 (→)" ${disabledIf(state.page >= d.page_count - 1)}>${ico('chevR',15)}</button><span class="sc-divider"></span><button class="sc-btn" data-action="zoom-out" title="缩小 (-)">${ico('zoomOut',15)}</button><span class="zoom-label" data-action="zoom-fit" title="点击适应窗口">${Math.round(currentZoom() * 100)}%</span><button class="sc-btn" data-action="zoom-in" title="放大 (+)">${ico('zoomIn',15)}</button><button class="sc-btn" data-action="zoom-fit" title="适应窗口 (0)">${ico('fit',15)}</button>`;
}

/* welcome */
function renderWelcome() {
  const recent = state.docs.slice(0, 6);
  const cards = recent.map(d => `<div class="recent-card" data-action="open-doc" data-id="${d.id}"><span class="recent-ico">${ico('file',19)}</span><div class="recent-meta"><div class="recent-name">${esc(d.title)}</div><div class="recent-sub">${d.dirty ? '<i class="dot-dirty"></i>有修改' : '已保存'} · ${d.page_count || '—'} 页 · v${d.current_version || d.version_count || 1}</div></div></div>`).join('');
  $('#welcome').innerHTML = `<div class="welcome-inner">
    <div class="welcome-hero"><div class="welcome-copy"><span class="kicker">${ico('spark',12)}&nbsp; DOCUMENT-CENTRIC · LOCAL FIRST</span><h1>以当前文档为中心，<br><em>让每一页随心而动。</em></h1><p class="welcome-lead">打开一份文档，就在它的工作台上完成阅读、选字复制、页面编辑、OCR、打印保存与格式导出。需要拼合时，把多份文档一起拖进来，自由选择每一页、拖拽排好顺序。</p><div class="welcome-actions"><button class="btn primary big-hero" data-action="open-file">${ico('folder',18)} 打开文档</button><button class="btn lg" data-action="open-path">${ico('path',17)} 输入本机路径</button><button class="btn lg" data-action="new-blank">${ico('new',17)} 新建空白</button></div><div class="welcome-note">${ico('shield',14)} 文件留在本机，不登录、不上传。可直接把 PDF、Word、Excel、PPT、CAD、图片或文本拖到窗口。</div></div>
      <div class="hero-art" aria-hidden="true"><div class="float-chip c1">${ico('text',15)} 选中即复制</div><div class="float-chip c2">${ico('layers',15)} 拖拽排页序</div><div class="float-chip c3">${ico('compare',15)} 旧版差异标注</div><div class="float-dot"></div><div class="float-dot d2"></div><div class="hero-paper"><div class="hp-band"></div><div class="hp-title">一页文档，整条工作流</div><div class="hp-line w88"></div><div class="hp-line w70"></div><div class="hp-line w45"></div><div class="hp-img"><svg viewBox="0 0 170 80" preserveAspectRatio="none"><path d="M0 64 C30 44 45 68 70 46 S120 38 170 18 V80 H0Z" fill="#c7dfe8" opacity=".68"/><path d="M0 72 C45 58 80 76 110 54 S150 58 170 40 V80 H0Z" fill="#83b8c7" opacity=".58"/><circle cx="130" cy="19" r="9" fill="#f6b58e" opacity=".8"/></svg></div><div class="hp-line w88"></div><div class="hp-line w70"></div><div class="hp-line w45"></div></div><div class="hero-stamp">${ico('check',29)}</div></div></div>
    <div class="recent-section"><div class="recent-head"><h2>最近会话</h2><span class="muted small">${state.docs.length ? '工作副本与版本已为你保留' : '打开后会自动出现在这里'}</span></div><div class="recent-grid">${cards || `<div class="welcome-empty">还没有文档会话。点击上方「打开文档」，或把文件拖到窗口开始。</div>`}</div></div>
    <div class="welcome-caps"><span>${ico('check',13)}原生文字选择与 Ctrl+C 复制</span><span>${ico('check',13)}可撤销的页面编辑与多版本保存</span><span>${ico('check',13)}打印快照与系统打印队列</span><span>${ico('check',13)}同一套 CLI 与桌面 API</span><span>${ico('check',13)}Office / CAD / 图片互转</span></div></div>`;
}

/* thumbnails / sidebars */
function thumbItem(d, i, opts = {}) {
  const active = opts.active === i, checked = opts.selected && opts.selected.has(i);
  return `<div class="thumb-item ${active ? 'active' : ''} ${checked ? 'checked' : ''}" data-action="thumb-click" data-index="${i}" draggable="${opts.draggable ? 'true' : 'false'}" title="${opts.draggable ? '单击阅读，勾选多页；拖动可调整顺序' : '单击跳到这一页'}"><img loading="lazy" src="/api/docs/${d.id}/thumb/${i}?r=${encodeURIComponent(d._rev || d.updated_at)}" alt="第 ${i + 1} 页">${opts.check ? `<span class="th-check" title="选择本页">${checked ? ico('check',12) : ''}</span>` : ''}<div class="th-label"><span>第 ${i + 1} 页</span></div></div>`;
}
function renderReadSidebar() {
  const el = $('#pageSidebar'), d = state.doc;
  if (!d) { el.innerHTML = `<div class="side-head"><h3>页面导航</h3></div><div class="thumb-empty">打开文档后，这里显示每一页的缩略图。<br>点击即可跳转。</div>`; return; }
  el.innerHTML = `<div class="side-head"><h3>页面导航</h3><span class="count">${d.page_count} 页</span></div><div class="thumb-tools"><span>单击跳转</span><button class="link-btn" data-action="save-quick">保存版本</button></div><div id="thumbScroll" class="thumb-scroll">${d.pages.map((p, i) => thumbItem(d, i, { active: state.page })).join('')}</div>`;
  requestAnimationFrame(() => { const a = el.querySelector('.thumb-item.active'); if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); });
}
function renderEditSidebar() {
  const el = $('#editSidebar'), d = state.doc;
  if (!d) { el.innerHTML = `<div class="side-head"><h3>页面列表</h3></div><div class="thumb-empty">打开文档后，在这里选择页面并拖动排序。</div>`; return; }
  const all = state.selected.size === d.page_count;
  el.innerHTML = `<div class="side-head"><h3>页面列表</h3><span class="count">${d.page_count} 页</span></div><div class="thumb-tools"><span>已选 <b class="text-accent">${state.selected.size}</b> 页</span><button class="link-btn" data-action="${all ? 'clear-selection' : 'select-all-pages'}">${all ? '清空选择' : '全选'}</button></div><div id="thumbScroll" class="thumb-scroll">${d.pages.map((p, i) => thumbItem(d, i, { active: state.page, selected: state.selected, check: true, draggable: true })).join('')}</div>`;
  requestAnimationFrame(() => { const a = el.querySelector('.thumb-item.active'); if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); });
}

/* reader surface & selectable text layer */
function currentZoom() {
  const d = state.doc; if (!d) return state.zoom;
  const info = d.pages[state.page], basePx = info.width * 96 / 72;
  if (state.fit) { const scroller = state.tab === 'pages' ? $('#editMain .page-scroll') : $('#pageScroll'); return clamp(((scroller ? Math.max(240, scroller.clientWidth) : 860) - 84) / basePx, 0.3, 2.2); }
  return state.zoom;
}
function layoutKey() { const d = state.doc; return d ? `${d.id}:${d._rev || d.updated_at}:${state.page}` : ''; }
function surfaceInfoHtml(d) {
  const info = d.pages[state.page], zoom = currentZoom(), widthPx = Math.round(info.width * 96 / 72 * zoom), dpi = clamp(Math.round(132 * zoom), 100, 260), r = encodeURIComponent(d._rev || d.updated_at);
  return { widthPx, html: `<div class="page-loading"><span class="spinner"></span></div><img class="page-img" src="/api/docs/${d.id}/page/${state.page}?dpi=${dpi}&r=${r}" alt="第 ${state.page + 1} 页" draggable="false" onload="this.parentElement?.querySelector('.page-loading')?.remove()"><div class="text-layer" aria-label="可选择文字层"></div>${state.posMode && state.textPos && state.textPos.page === state.page ? `<div class="page-pos-marker" style="left:${state.textPos.x * 100}%;top:${state.textPos.y * 100}%"></div>` : ''}` };
}
function paintSurface(surface, d) {
  if (!surface || !d) return;
  const data = surfaceInfoHtml(d);
  surface.style.width = data.widthPx + 'px'; surface.style.aspectRatio = `${d.pages[state.page].width} / ${d.pages[state.page].height}`;
  surface.classList.toggle('pos-mode', state.posMode && state.tab === 'pages'); surface.innerHTML = data.html;
  if (state.layout && state.layoutKey === layoutKey()) fillTextLayer(); else ensureLayout();
}
function fillTextLayer() {
  const layout = state.layout; if (!state.doc || !layout || layoutKey() !== state.layoutKey) return;
  $$('.page-surface .text-layer').forEach(layer => {
    const surface = layer.closest('.page-surface'), widthPx = surface.getBoundingClientRect().width || parseFloat(surface.style.width) || 600;
    const spans = (layout.spans || []).filter(s => s.horizontal && s.text && s.text.trim());
    layer.innerHTML = spans.map(s => `<span style="left:${s.x}%;top:${s.y}%;font-size:${(s.size * widthPx).toFixed(2)}px">${esc(s.text)}</span>`).join('');
  });
  $$('.page-scan-notice').forEach(n => n.remove());
  if (layout.has_text === false) { const host = state.tab === 'pages' ? $('#editMain .edit-canvas') : $('#readerArea'); if (host) { const n = document.createElement('div'); n.className = 'page-scan-notice'; n.innerHTML = `${ico('scan',15)} 本页没有可选择的文字层，可用右侧或顶部的 OCR 识别生成可搜索层`; host.appendChild(n); } }
}
async function ensureLayout() {
  const d = state.doc; if (!d) return;
  if (state.layout && state.layoutKey === layoutKey()) { fillTextLayer(); return; }
  const key = layoutKey(), seq = ++state.layoutSeq, id = d.id, page = state.page;
  try {
    const data = await api(`/api/docs/${id}/layout?index=${page}`);
    if (seq !== state.layoutSeq || !state.doc || state.doc.id !== id || state.page !== page) return;
    state.layout = data; state.layoutKey = key; fillTextLayer(); renderReadInspector(); renderEditInspector();
  } catch (err) { /* 页面仍可作为图像阅读 */ }
}
function renderReaderView() {
  const d = state.doc;
  if (!d) { $('#welcome').hidden = false; $('#pageStage').hidden = true; renderWelcome(); renderReadInspector(); return; }
  $('#welcome').hidden = true; $('#pageStage').hidden = false;
  const surf = $('#pageSurface'); if (surf) paintSurface(surf, d);
  renderReadSidebar(); renderReadInspector();
}
function renderReadInspector() {
  const el = $('#inspector'), d = state.doc;
  if (!d) { el.innerHTML = `<div class="insp-head"><div class="eyebrow">DOCUMENT ASSISTANT</div><h2>文档助手</h2><p>先打开一份 PDF，之后的工具都作用在它身上。</p></div><div class="insp-section highlight"><div class="sec-title">${ico('select',16)} 当前文档 · 阅读优先</div><div class="sec-desc">在页面上直接拖选文字，按 <b>Ctrl+C</b> 即可粘贴到 Word、微信、浏览器或其他软件。</div><div class="btn-row"><button class="btn primary sm" data-action="open-file">${ico('folder',14)} 打开 PDF</button><button class="btn sm" data-action="open-path">${ico('path',14)} 路径</button></div></div><div class="insp-section teal"><div class="sec-title">${ico('layers',16)} 一个文档，一条工作流</div><div class="meta-lines"><b>1 · 打开阅读</b>　选字复制、跳页、缩放<br><b>2 · 精修页面</b>　重排、旋转、删插、叠加文字<br><b>3 · 识别转换</b>　OCR 写回当前文档，导出多格式<br><b>4 · 版本与对比</b>　多版本可回溯，差异标在旧版</div></div><div class="insp-section"><div class="sec-title">${ico('merge',16)} 多文档怎么拼？</div><div class="sec-desc">切到「合并组装」，拖入多个文件；按单一页、多页或间隔页挑出需要的页面，加入右侧顺序后自由拖动调整。</div><button class="btn sm wide" data-action="set-tab" data-tab="merge">${ico('merge',14)} 打开合并组装台</button></div>`; return; }
  const scanned = state.layout && state.layoutKey === layoutKey() && !state.layout.has_text, versions = d.versions || [], recent = versions.slice(-3).reverse();
  const layout = state.layout && state.layoutKey === layoutKey() ? state.layout : null;
  el.innerHTML = `<div class="insp-head"><div class="eyebrow">CURRENT DOCUMENT</div><h2>${esc(d.title)}</h2><p>${d.page_count} 页 · 当前为版本 v${d.current_version}${d.dirty ? ' · 工作副本有未保存修改' : ' · 工作副本已保存'}</p></div>
    <div class="insp-section highlight"><div class="sec-title">${ico('select',16)} 选取文字，直接复制</div><div class="tip-box"><b>鼠标左键拖选</b>页面上的文字，再按 <b>Ctrl+C</b>。切换软件后直接 Ctrl+V，保留真实文字而非截图。${layout ? (layout.has_text ? `本页识别到 <b>${(layout.spans || []).filter(s => s.text.trim()).length}</b> 个文本片段。` : '<b>本页没有文字层</b>，请先 OCR。') : ''}</div><div class="btn-row"><button class="btn sm" data-action="copy-page">${ico('copy',14)} 复制本页</button><button class="btn sm" data-action="copy-all">${ico('clipboard',14)} 复制全文</button></div></div>
    <div class="insp-section teal"><div class="sec-title">${ico('scan',16)} 识别扫描页 · 写回当前文档</div><div class="sec-desc">识别结果成为新工作副本，可撤销；原稿与已保存版本保持不变。${scanned ? ' <b class="text-accent">推荐现在识别本页。</b>' : ''}</div><div class="field"><label>识别页码 <small>留空 = 全文</small></label><input id="ocrPagesInput" class="input" value="${esc(state.ocrPages)}" placeholder="全部页；或 2-4"></div><div class="btn-row"><button class="btn teal sm wide" data-action="run-ocr">${ico('scan',14)} 识别并生成可搜索层</button></div></div>
    <div class="insp-section"><div class="sec-title">${ico('layers',16)} 版本与保存</div><div class="meta-lines mb8">最新版本 <b>v${d.current_version}</b> · ${fmtTime(versions[versions.length - 1]?.created_at)}<br>${d.last_action ? `最近操作：<b>${esc(d.last_action)}</b>` : '尚未修改，原件已保存。'}</div>${recent.map(v => `<div class="version-mini"><span class="ver-tag">v${String(v.number).padStart(3,'0')}</span><span class="ver-name" title="${esc(v.label)}">${esc(v.label)}</span><span class="muted">${fmtTime(v.created_at)}</span></div>`).join('') || '<div class="ver-empty">打开原件即生成 v001。</div>'}<div class="btn-row mt8"><button class="btn sm primary" data-action="save-as">${ico('save',14)} 另存为新版本</button><button class="btn sm" data-action="open-versions">${ico('clock',14)} 版本管理</button></div></div>
    <div class="insp-section"><div class="sec-title">${ico('file',16)} 当前文档还能做什么</div><div class="btn-row"><button class="btn sm" data-action="set-tab" data-tab="pages">${ico('edit',14)} 编辑页面</button><button class="btn sm" data-action="set-tab" data-tab="convert">${ico('export',14)} 转换格式</button><button class="btn sm" data-action="open-print">${ico('print',14)} 打印</button></div></div>`;
}

/* page edit view */
function renderEditView() {
  const el = $('#editMain'), d = state.doc;
  if (!d) { el.innerHTML = `<div class="empty-state"><div class="big-ico">${ico('layers',31)}</div><h2>这里是你当前文档的编辑台</h2><p>打开文档后，左侧勾选一个或多个页面即可旋转、复制、删除、提取；拖动缩略图调整页面顺序，点击「叠加文字」后可在页面上落点输入。</p><button class="btn primary" data-action="open-file">${ico('folder',16)} 打开文档</button></div>`; return; }
  const data = surfaceInfoHtml(d);
  el.innerHTML = `<div class="edit-stage"><div class="edit-banner">${ico(state.posMode ? 'text' : 'edit',16)} <span>${state.posMode ? '落点模式：在页面上单击要写入文字的位置，再到右侧输入内容。' : '页面编辑正在作用于当前文档工作副本；拖动左侧缩略图可重排整页顺序。'}</span><span class="spacer"></span><span class="pill ${d.dirty ? 'warn' : 'ok'}">${d.dirty ? '● 未保存副本' : '已保存'} · v${d.current_version}</span></div><div class="edit-canvas"><div class="page-scroll"><div id="editSurface" class="page-surface ${state.posMode ? 'pos-mode' : ''}" style="width:${data.widthPx}px;aspect-ratio:${d.pages[state.page].width} / ${d.pages[state.page].height}">${data.html}</div></div></div></div>`;
  renderEditSidebar(); renderEditInspector(); ensureLayout();
}
function renderEditInspector() {
  const el = $('#editInspector'), d = state.doc;
  if (!d) { el.innerHTML = `<div class="insp-head"><div class="eyebrow">PAGE TOOLS</div><h2>页面工具</h2><p>打开文档后可用。</p></div>`; return; }
  const versions = d.versions || [], selected = Array.from(state.selected).sort((a,b)=>a-b);
  el.innerHTML = `<div class="insp-head"><div class="eyebrow">PAGE DESIGN</div><h2>${state.posMode ? '叠加文字' : '页面精修'}</h2><p>当前第 ${state.page + 1} 页 · 已选择 ${selected.length} 页${selected.length ? `（${selected.slice(0,6).map(x=>x+1).join('、')}${selected.length>6?'…':''}）` : '；未勾选时操作当前页'}</p></div>
    <div class="insp-section ${state.posMode ? 'highlight' : ''}"><div class="sec-title">${ico('text',16)} 在当前页叠加文字</div><div class="sec-desc">${state.posMode ? (state.textPos && state.textPos.page === state.page ? `已定位：左边距 ${(state.textPos.x * 100).toFixed(1)}%，上边距 ${(state.textPos.y * 100).toFixed(1)}%。` : '请先在页面上单击一个位置。') : '点击「在页面落点」后，在页面上单击要放文字的位置。也可以直接写入左上默认位置。'}</div><div class="btn-row mb8"><button class="btn sm ${state.posMode ? 'primary' : ''}" data-action="start-add-text">${ico('select',14)} ${state.posMode ? '重新落点' : '在页面落点'}</button><button class="btn sm" data-action="cancel-add-text" ${disabledIf(!state.posMode)}>取消</button></div><div class="field"><label>文字内容 <small>支持换行</small></label><textarea id="addTextInput" class="input" placeholder="输入要叠加到页面上的文字…">${esc(state.addDraft || '')}</textarea></div><div class="field-row"><div class="field"><label>字号 pt</label><input id="addSizeInput" class="input" type="number" min="6" max="144" value="${state.addSize || 18}"></div><div class="field"><label>颜色</label><input id="addColorInput" class="input-color" type="color" value="${state.addColor || '#c4472d'}"></div></div><div class="btn-row mt8"><button class="btn primary sm wide" data-action="submit-add-text">${ico('plus',14)} 写入当前工作副本</button></div></div>
    <div class="insp-section"><div class="sec-title">${ico('move',16)} 多页操作</div><div class="sec-desc">在左侧勾选页面，可多选；也可用顶部工具按当前页操作。</div><div class="btn-row"><button class="btn sm" data-action="duplicate-pages">${ico('copy',14)} 复制</button><button class="btn sm danger" data-action="delete-pages">${ico('trash',14)} 删除</button><button class="btn sm" data-action="extract-pages">${ico('export',14)} 提取</button></div></div>
    <div class="insp-section"><div class="sec-title">${ico('clock',16)} 版本历史</div><div class="meta-lines mb8">当前工作副本基于 v${d.current_version}，${d.dirty ? '<b class="text-accent">有未保存修改</b>' : '内容已保存'}。所有编辑都可逐步撤销，原件不被改写。</div>${versions.slice(-4).reverse().map(v => `<div class="version-mini"><span class="ver-tag">v${String(v.number).padStart(3,'0')}</span><span class="ver-name" title="${esc(v.label)}">${esc(v.label)}</span><button class="link-btn" data-action="restore-version" data-number="${v.number}">恢复</button></div>`).join('')}<div class="btn-row mt8"><button class="btn sm primary" data-action="save-quick">${ico('save',14)} 保存作品为新版本</button><button class="btn sm" data-action="open-versions">管理全部</button></div></div>`;
}
