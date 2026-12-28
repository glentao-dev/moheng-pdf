/* 墨衡 5.4 · 多文件标签栏 / 保存与另存为中心 / 页面缩略图总览（缩小即显示全部页面并可拖拽排序） */
(() => {
  'use strict';
  const $w = s => document.querySelector(s);
  const views = new Map();
  let restoring = false, pendingCloseId = null, ovDrag = null;
  const escA = s => esc(String(s ?? ''));
  const shortTitle = (s, n = 24) => { s = String(s || '未命名'); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // ══════════════ 1. 保存 / 另存为中心 ══════════════
  const SAVE_FORMATS = [
    ['pdf', 'PDF 文档', 'PDF 保留所选版本原貌，直接另存到目标路径。'],
    ['docx', 'Word 文档 DOCX', 'Word 流式重排，可继续编辑；复杂版式请另存 PDF。'],
    ['xlsx', 'Excel 工作簿 XLSX', '有边框表格提取到工作表；不含表格时逐页文本。'],
    ['pptx', 'PowerPoint 演示 PPTX', '每页一张高清图，保持视觉版式。'],
    ['docx', 'Word 文档 DOCX', '']
  ];
  const SAVE_FORMAT_IDS = ['pdf', 'ofd', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'html', 'png', 'jpg', 'svg', 'dxf', 'json'];
  const SAVE_FORMAT_NAMES = { pdf: 'PDF 文档', ofd: 'OFD 版式文档（GB/T 33190）', docx: 'Word 文档 DOCX', xlsx: 'Excel 工作簿 XLSX', pptx: 'PowerPoint 演示 PPTX', txt: '纯文本 TXT', md: 'Markdown', html: 'HTML 网页', png: 'PNG 图片', jpg: 'JPG 图片', svg: 'SVG 矢量图', dxf: 'DXF CAD', json: 'JSON 文本索引' };
  const FORMAT_HINTS = { pdf: 'PDF 保留所选版本原貌，另存不会改变当前版本或原稿。', ofd: 'OFD 按页保真封装为 OFD 1.1 版式包（GB/T 33190），可在 WPS / 福昕等 OFD 阅读器中打开；另存不会改变当前版本或原稿。', docx: 'DOCX 由本地引擎重排文字与表格，可继续编辑；复杂版式可改选 PDF。', xlsx: 'XLSX 优先提取有边框表格，其余内容按逐页文本写入工作表。', pptx: 'PPTX 每页一张高清图，保持视觉版式。', png: 'PNG 按页输出到目标目录，可在下方路径指定目录名。', jpg: 'JPG 按页输出到目标目录，可在下方路径指定目录名。', svg: 'SVG 按页输出矢量文件到目标目录。', txt: 'TXT 输出所选版本文字层。', md: 'Markdown 保留标题与段落结构。', html: 'HTML 保留基础段落样式。', dxf: 'DXF 以矢量线条、曲线与文字近似输出。', json: 'JSON 包含元数据、目录与逐页全文索引。' };
  function saveStem(d) { return String(d.title || '文档').replace(/\.[^.]+$/, ''); }
  function saveVersionLabel(d, version) { return version === 'latest' ? '工作副本' : ('v' + String(version).padStart(3, '0')); }
  function defaultSavePath(d, version, fmt) {
    const base = `C:\\Users\\Public\\Documents\\MohPDF\\exports\\${saveStem(d)}-${saveVersionLabel(d, version)}`;
    if (fmt === 'png' || fmt === 'jpg') return base + '-' + fmt;
    return base + '.' + fmt;
  }
  function openSaveCenter() {
    const d = state.doc;
    if (!d) { toast('请先打开一份文档，再使用保存 / 另存为', 'error'); return; }
    const versions = (d.versions || []).slice().reverse();
    const verOpts = `<option value="latest">当前工作副本（v${d.current_version}${d.dirty ? ' · 含未保存修改' : ' · 与已保存一致'}）</option>` + versions.map(v => `<option value="${v.number}">v${String(v.number).padStart(3, '0')} · ${esc(v.label || '保存版本')}${v.number === d.current_version ? ' · 当前版本' : ''}</option>`).join('');
    const fmtOpts = SAVE_FORMAT_IDS.map(id => `<option value="${id}">${esc(SAVE_FORMAT_NAMES[id] || id.toUpperCase())}（.${id}）</option>`).join('');
    showModal(`${modalHead('SAVE & SAVE AS', '保存版本与另存为', '保存把当前工作副本写成新版本；另存为可选择不同历史版本或当前工作副本，并输出为 PDF 或其他文件格式。原稿与已有版本保持不动。')}
      <div class="modal-body save-center-body">
        <div class="save-doc-line">${ico('file', 18)}<div><b>${esc(d.title)}</b><span>${d.page_count} 页 · 当前版本 v${d.current_version}${d.dirty ? ' · 含未保存修改' : ' · 已保存'}</span></div></div>
        <section class="save-center-sec"><div class="save-sec-head"><span class="save-step">A</span><div><h3>保存当前修改为新版本</h3><p>写入版本历史，作为新的里程碑；当前文档内容与页码保持现状。</p></div></div>
          <div class="save-inline"><input id="saveCenterLabel" class="input" maxlength="80" value="${escA(d.last_action || '手动保存')}" placeholder="版本说明，例如：校订后保存"><button type="button" class="btn primary" id="saveCenterSave">${ico('save', 15)} 保存新版本</button></div></section>
        <section class="save-center-sec"><div class="save-sec-head"><span class="save-step">B</span><div><h3>另存为不同版本 / 其他文件格式</h3><p>历史版本读取各自独立快照；当前工作副本包含尚未保存的修改。</p></div></div>
          <div class="save-grid"><div class="field"><label for="saveCenterVersion">来源版本</label><select id="saveCenterVersion" class="input">${verOpts}</select></div><div class="field"><label for="saveCenterFormat">目标格式</label><select id="saveCenterFormat" class="input">${fmtOpts}</select></div></div>
          <div class="field"><label for="saveCenterTarget">另存到 <small>可直接修改或粘贴完整路径</small></label><div class="save-target-row"><input id="saveCenterTarget" class="input mono" value="${escA(defaultSavePath(d, 'latest', 'pdf'))}"><button type="button" class="btn" id="saveCenterPick">${ico('folder', 14)} 编辑路径</button></div></div>
          <div class="save-center-note">${ico('info', 14)} <span id="saveCenterHint">${esc(FORMAT_HINTS.pdf)}</span></div>
          <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="button" class="btn accent" id="saveCenterExport">${ico('export', 15)} 另存为文件</button></div>
        </section>
      </div>`, 'save-center-modal');
    const verSel = $w('#saveCenterVersion'), fmtSel = $w('#saveCenterFormat'), target = $w('#saveCenterTarget'), hint = $w('#saveCenterHint'), pick = $w('#saveCenterPick'), saveBtn = $w('#saveCenterSave'), exportBtn = $w('#saveCenterExport'), label = $w('#saveCenterLabel');
    const refreshTarget = () => { target.value = defaultSavePath(d, verSel.value, fmtSel.value); hint.textContent = FORMAT_HINTS[fmtSel.value] || ''; };
    verSel.addEventListener('change', refreshTarget); fmtSel.addEventListener('change', refreshTarget);
    pick.addEventListener('click', () => { target.focus(); target.select(); toast('可直接输入或粘贴完整路径；例如 D:\\输出\\报告.pdf', 'ok', 2800); });
    saveBtn.addEventListener('click', async () => {
      const text = (label.value || '').trim() || '手动保存'; saveBtn.disabled = true;
      try {
        const res = await withBusy('正在保存当前文档的新版本…', () => api(`/api/docs/${d.id}/save`, { method: 'POST', body: { label: text, force_new: true } }));
        const info = await api(`/api/docs/${d.id}`); putDoc(info); state.doc = info; state.versionTag = String(info.current_version); closeModal(); toast(`已保存为新版本 v${info.current_version}（${text}）`, 'ok'); renderAll();
      } catch (err) { fail(err); } finally { saveBtn.disabled = false; }
    });
    exportBtn.addEventListener('click', async () => {
      const fmt = fmtSel.value, version = verSel.value, outPath = (target.value || '').trim();
      if (!outPath) { toast('请填写另存的目标路径', 'error'); target.focus(); return; }
      exportBtn.disabled = true;
      try {
        const res = await withBusy(`正在将${version === 'latest' ? '当前工作副本' : '版本 v' + version}另存为 ${fmt.toUpperCase()}…`, () => api(`/api/docs/${d.id}/export`, { method: 'POST', body: { format: fmt, version, target: outPath } }));
        const where = res.output || res.target || ((res.files || [])[0]) || outPath;
        closeModal(); toast(`已另存为 ${fmt.toUpperCase()}${version === 'latest' ? '（当前工作副本）' : '（历史版本 v' + version + '）'}：${where}`, 'ok', 5800); renderAll();
      } catch (err) { fail(err); } finally { exportBtn.disabled = false; }
    });
  }
  window.MohSaveCenter = { open: openSaveCenter, defaultSavePath };
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-action="open-save-center"]'); if (!t) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); openSaveCenter();
  }, true);

  // ══════════════ 2. 多文件标签栏与独立视图 ══════════════
  function activeEbook() { return window.MohExt && MohExt._state && MohExt._state.book ? MohExt._state.book : null; }
  function saveCurrentView() {
    if (!state.doc) return; const id = state.doc.id;
    if (!['read', 'pages', 'editorial', 'compare'].includes(state.tab)) return;
    const old = views.get(id) || {}; views.set(id, Object.assign(old, { page: state.page, zoom: state.zoom, fit: state.fit, tab: state.tab }));
  }
  function renderTabs() {
    const bar = $w('#docTabs'); if (!bar) return;
    const book = activeEbook();
    const parts = [];
    const homeActive = !state.doc && !(state.tab === 'ebooks' && book);
    parts.push(`<button type="button" class="doc-tab-home ${homeActive ? 'active' : ''}" data-doc-tab="__home__" title="首页与地址簿"><span class="doc-tab-home-ico">${ico('home', 14)}</span><span class="doc-tab-title">首页</span></button>`);
    for (const d of state.docs) {
      const active = state.doc && state.doc.id === d.id && !(state.tab === 'ebooks' && book);
      parts.push(`<div class="doc-tab ${active ? 'active' : ''}" data-doc-tab="${d.id}" title="${escA(d.title)}">
        <button type="button" class="doc-tab-main" data-tab-open="${d.id}">${ico('file', 14)}<span class="doc-tab-title">${esc(shortTitle(d.title))}</span>${d.dirty ? '<i class="doc-tab-dirty" title="有未保存修改"></i>' : ''}</button>
        <button type="button" class="doc-tab-close" data-tab-close="${d.id}" title="关闭此文件标签 (Ctrl+W)" aria-label="关闭 ${escA(d.title)}">${ico('close', 11)}</button>
      </div>`);
    }
    if (book) {
      const key = 'ebook:' + book.id; const active = state.tab === 'ebooks';
      parts.push(`<div class="doc-tab doc-tab-ebook ${active ? 'active' : ''}" data-doc-tab="${key}" title="${escA(book.title)}">
        <button type="button" class="doc-tab-main" data-tab-open="${key}">${ico('layers', 14)}<span class="doc-tab-title">${esc(shortTitle(book.title))}</span><i class="doc-tab-kind">电子书</i></button>
        <button type="button" class="doc-tab-close" data-tab-close="${key}" title="关闭电子书标签" aria-label="关闭 ${escA(book.title)}">${ico('close', 11)}</button>
      </div>`);
    }
    parts.push(`<button type="button" class="doc-tab-add" data-tab-open-new="1" title="打开另一个文件（作为新标签）">${ico('plus', 14)}<span>打开</span></button>`);
    if (!state.docs.length && !book) parts.push('<span class="doc-tab-empty">打开文件后，每个文件在这里拥有独立标签与阅读位置</span>');
    bar.innerHTML = parts.join('');
    requestAnimationFrame(() => { const a = bar.querySelector('.doc-tab.active'); if (a && a.scrollIntoView) a.scrollIntoView({ inline: 'nearest', block: 'nearest' }); });
  }
  async function openEbookTab(id) {
    saveCurrentView(); const before = activeEbook();
    if (!(state.tab === 'ebooks' && before && before.id === id)) {
      switchTab('ebooks');
      if (!(MohExt._state.book && MohExt._state.book.id === id)) { try { await MohExt.openBook(id); } catch (err) { fail(err); } }
    }
    renderTabs();
  }
  async function openDocTab(id, skipSave = false) {
    const target = docById(id); if (!target) return;
    const sameDoc = state.doc && state.doc.id === id && state.tab !== 'ebooks';
    if (sameDoc) { if (state.tab === 'merge' || state.tab === 'convert' || state.tab === 'tools') { restoring = true; try { switchTab('read'); } finally { restoring = false; } } renderTabs(); return; }
    if (!skipSave) saveCurrentView();
    const v = views.get(id) || { page: 0, zoom: 1, fit: true, tab: 'read' };
    restoring = true;
    try {
      await openDocById(id);
      if (state.doc) {
        state.page = clamp(Number(v.page) || 0, 0, Math.max(0, state.doc.page_count - 1));
        state.fit = v.fit !== false; state.zoom = v.zoom || 1; state.layout = null; state.layoutKey = null; state.selected.clear();
        const dest = ['read', 'pages', 'editorial', 'compare'].includes(v.tab) ? v.tab : 'read';
        if (dest === 'read') renderAll(); else switchTab(dest);
      }
    } catch (err) { fail(err); } finally { restoring = false; renderTabs(); }
  }
  function openCloseConfirm(info) {
    pendingCloseId = info.id;
    showModal(`${modalHead('CLOSE FILE WINDOW', '关闭这个文件标签', '该文件含未保存修改。可以保存为新版本后关闭，或直接关闭（原稿与已保存版本仍保留）。')}
      <div class="modal-body"><div class="save-doc-line">${ico('file', 18)}<div><b>${esc(info.title)}</b><span>${info.page_count || '—'} 页 · 当前 v${info.current_version || 1} · 有未保存修改</span></div></div>
      <div class="modal-actions"><button type="button" class="btn" data-action="modal-close" data-tab-close-answer="cancel">取消</button><button type="button" class="btn ghost-danger" data-tab-close-answer="discard">直接关闭</button><button type="button" class="btn primary" data-tab-close-answer="save">${ico('save', 15)} 保存并关闭</button></div></div>`, 'narrow');
  }
  async function performCloseDoc(id, saveFirst = false) {
    const info = docById(id); if (!info) return; const title = info.title;
    try {
      if (saveFirst) { await withBusy(`正在保存「${title}」的新版本…`, () => api(`/api/docs/${id}/save`, { method: 'POST', body: { label: '关闭前保存', force_new: true } })); }
      await withBusy(`正在关闭「${title}」…`, () => api(`/api/docs/${id}/close`, { method: 'POST' }));
      const wasActive = !!(state.doc && state.doc.id === id);
      state.docs = state.docs.filter(d => d.id !== id); views.delete(id);
      const m = state.merge; if (m) { if (m.checkedDocs) m.checkedDocs.delete(id); if (m.activeId === id) { m.activeId = ''; m.picked = new Set(); m.anchor = null; m.items = (m.items || []).filter(it => it.doc_id !== id); if (m.selected) m.selected.clear(); } }
      if (wasActive) {
        state.doc = null; state.docId = null; state.layout = null; state.layoutKey = null; state.selected.clear();
        const next = state.docs[0];
        if (next) { await openDocTab(next.id, true); toast(`已关闭「${title}」，已切换到下一个文件标签`, 'ok'); }
        else { if (window.MohShell && MohShell.goHome) await MohShell.goHome(); else renderAll(); toast(`已关闭「${title}」，回到首页`, 'ok'); }
      } else { if (typeof normalizeMergeSelection === 'function' && m) normalizeMergeSelection(m); renderAll(); toast(`已关闭「${title}」`, 'ok'); }
    } catch (err) { fail(err); }
  }
  async function closeDocTab(id) {
    const info = docById(id); if (!info) return;
    const activeLive = state.doc && state.doc.id === id ? state.doc : null;
    const dirty = activeLive ? activeLive.dirty : info.dirty;
    if (dirty) { openCloseConfirm(activeLive || info); return; }
    await performCloseDoc(id, false);
  }
  async function closeEbookTab() {
    const book = activeEbook(); if (!book) return; const title = book.title; const wasActive = state.tab === 'ebooks';
    try { if (window.MohExt && MohExt.closeReader) MohExt.closeReader(); } catch (_) {}
    if (wasActive) {
      if (state.doc) { await openDocTab(state.doc.id, true); } else if (window.MohShell && MohShell.goHome) await MohShell.goHome(); else renderAll();
    } else renderTabs();
    toast(`已关闭电子书标签「${title}」，书籍仍保留在书架`, 'ok');
  }
  document.addEventListener('click', e => {
    const ans = e.target.closest('[data-tab-close-answer]'); if (ans) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); const id = pendingCloseId; pendingCloseId = null; const act = ans.dataset.tabCloseAnswer;
      if (act === 'cancel') { closeModal(); return; }
      closeModal(); if (id) performCloseDoc(id, act === 'save'); return;
    }
    const closeBtn = e.target.closest('[data-tab-close]'); if (closeBtn) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); const id = closeBtn.dataset.tabClose; if (id && id.startsWith('ebook:')) closeEbookTab(); else if (id) closeDocTab(id); return;
    }
    const openBtn = e.target.closest('[data-tab-open]'); if (openBtn) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); const id = openBtn.dataset.tabOpen; if (id && id.startsWith('ebook:')) openEbookTab(id.slice(6)); else if (id) openDocTab(id); return;
    }
    const home = e.target.closest('[data-doc-tab="__home__"]'); if (home) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); saveCurrentView(); if (window.MohShell && MohShell.goHome) MohShell.goHome(); else { state.doc = null; state.docId = null; state.tab = 'read'; renderAll(); } renderTabs(); return;
    }
    if (e.target.closest('[data-tab-open-new]')) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); if (typeof pickFiles === 'function') pickFiles('read'); }
  }, true);

  // ══════════════ 3. 页面缩略图总览（缩小 & 拖拽排序） ══════════════
  const origRenderEditView = window.renderEditView;
  function overviewActive() { return !!(state.doc && state.tab === 'pages' && !state.posMode && !state.fit && state.zoom <= 0.70 && state.doc.page_count > 0); }
  function renderPagesOverview(el, d) {
    const rev = encodeURIComponent(d._rev || d.updated_at);
    const zoomPct = Math.round(state.zoom * 100);
    const cards = d.pages.map((p, i) => {
      const sel = state.selected.has(i), cur = state.page === i;
      return `<div class="overview-thumb ${sel ? 'is-selected' : ''} ${cur ? 'is-current' : ''}" draggable="true" data-overview-index="${i}" data-ws54-action="overview-open" title="点击放大第 ${i + 1} 页；按住拖动可调整页面顺序">
        <div class="overview-cover"><img loading="lazy" src="/api/docs/${d.id}/thumb/${i}?dpi=64&r=${rev}" alt="第 ${i + 1} 页" draggable="false"></div>
        <div class="overview-foot"><span class="overview-no">${String(i + 1).padStart(2, '0')}</span><span class="overview-label">${sel ? '已选' : '第 ' + (i + 1) + ' 页'}${cur ? ' · 当前' : ''}</span><button type="button" class="overview-check ${sel ? 'on' : ''}" data-ws54-action="overview-check" data-index="${i}" title="选择此页" aria-label="选择第 ${i + 1} 页">${sel ? ico('check', 11) : ''}</button></div>
      </div>`;
    }).join('');
    el.innerHTML = `<div class="edit-stage pages-overview-stage"><div class="edit-banner">${ico('layers', 16)} <span>缩略图总览 · 当前 ${zoomPct}% · 已显示全部 ${d.page_count} 页：拖动任意缩略图调整页面顺序，点击缩略图放大回单页。</span><span class="spacer"></span><span class="pill ${d.dirty ? 'warn' : 'ok'}">${d.dirty ? '● 未保存副本' : '已保存'} · v${d.current_version}</span></div>
      <div class="pages-overview" id="pagesOverview"><div class="overview-head"><div><span class="overview-kicker">FULL DOCUMENT CONTACT SHEET</span><h2>全部页面缩略图 <em>${d.page_count}</em></h2><p>缩小查看整份文档；按住缩略图拖到目标页前或后即可重排，松开自动保存为工作副本的新顺序（可撤销）。</p></div><div class="overview-actions"><span class="overview-zoom">${zoomPct}%</span><button type="button" class="btn sm" data-ws54-action="overview-check-all">${state.selected.size === d.page_count && d.page_count ? '取消全选' : '全选页面'}</button><button type="button" class="btn sm primary" data-ws54-action="overview-close">${ico('zoomIn', 14)} 放大回单页</button></div></div>
      <div class="overview-grid" data-overview-list>${cards}</div><div class="overview-footnote">${ico('move', 13)} 拖拽缩略图即可调整页面位置</div></div></div>`;
    if (typeof renderEditSidebar === 'function') renderEditSidebar();
    if (typeof renderEditInspector === 'function') renderEditInspector();
  }
  window.renderEditView = function renderEditViewV54() {
    if (overviewActive()) { const el = $w('#editMain'); if (el) { renderPagesOverview(el, state.doc); return; } }
    return origRenderEditView.apply(this, arguments);
  };
  function clearOvDrag() { ovDrag = null; document.querySelectorAll('.overview-thumb').forEach(x => x.classList.remove('ov-dragging', 'ov-drop-before', 'ov-drop-after')); }
  document.addEventListener('dragstart', e => {
    const t = e.target.closest && e.target.closest('.overview-thumb'); if (!t || !overviewActive()) return;
    ovDrag = { from: Number(t.dataset.overviewIndex), over: null, after: null }; t.classList.add('ov-dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'overview:' + ovDrag.from); } catch (_) {}
  }, true);
  document.addEventListener('dragover', e => {
    if (!ovDrag) return; const t = e.target.closest && e.target.closest('.overview-thumb'); if (!t) return;
    e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    const r = t.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    document.querySelectorAll('.overview-thumb').forEach(x => { if (x !== t) x.classList.remove('ov-drop-before', 'ov-drop-after'); });
    t.classList.toggle('ov-drop-after', after); t.classList.toggle('ov-drop-before', !after);
    ovDrag.over = t; ovDrag.after = after;
  }, true);
  document.addEventListener('drop', e => {
    if (!ovDrag) return; const t = e.target.closest && e.target.closest('.overview-thumb'); if (!t) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const from = ovDrag.from, targetIdx = Number(t.dataset.overviewIndex), r = t.getBoundingClientRect();
    const after = (ovDrag.over === t && ovDrag.after !== null) ? ovDrag.after : (e.clientY > r.top + r.height / 2);
    let dest = targetIdx + (after ? 1 : 0); if (from < dest) dest -= 1;
    clearOvDrag();
    if (dest !== from && Number.isInteger(dest)) { if (typeof commitPageDrag === 'function') commitPageDrag(from, dest); }
  }, true);
  document.addEventListener('dragend', () => { if (ovDrag) clearOvDrag(); }, true);
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-ws54-action]'); if (!t) return; const act = t.dataset.ws54Action; if (!overviewActive()) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (act === 'overview-close') { state.fit = true; state.layout = null; state.layoutKey = null; renderAll(); toast('已放大回单页视图', 'ok', 1800); }
    else if (act === 'overview-check') { const i = Number(t.dataset.index); if (state.selected.has(i)) state.selected.delete(i); else state.selected.add(i); renderAll(); }
    else if (act === 'overview-check-all') { if (state.selected.size === state.doc.page_count) state.selected.clear(); else state.selected = new Set(state.doc.pages.map(p => p.index)); renderAll(); }
    else if (act === 'overview-open') { const i = Number(t.dataset.overviewIndex); state.page = clamp(i, 0, state.doc.page_count - 1); state.fit = true; state.zoom = 1; state.layout = null; state.layoutKey = null; renderAll(); toast(`已打开第 ${i + 1} 页单页视图；再次缩小可返回缩略图总览`, 'ok', 2600); }
  }, true);
  document.addEventListener('wheel', e => { if (!e.ctrlKey || !overviewActive() || !e.target.closest?.('#pagesOverview')) return; e.preventDefault(); setZoom(currentZoom() + (e.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });

  // ══════════════ 包装 renderAll / switchTab / 快捷键 ══════════════
  const prevSwitchTab = window.switchTab;
  window.switchTab = function (tab) {
    if (!restoring) saveCurrentView();
    const r = prevSwitchTab.apply(this, arguments);
    renderTabs();
    return r;
  };
  const prevRenderAll = window.renderAll;
  window.renderAll = function () {
    const r = prevRenderAll.apply(this, arguments);
    renderTabs();
    return r;
  };
  window.MohWorkspace54 = { renderTabs, openSaveCenter, closeDocTab, openDocTab, views, performCloseDoc };
  window.addEventListener('keydown', e => {
    const ctrl = e.ctrlKey || e.metaKey; if (!ctrl || e.altKey) return;
    if (!e.shiftKey && e.key.toLowerCase() === 'w') {
      if (!state.docs.length && !activeEbook()) return; e.preventDefault(); e.stopPropagation();
      if (activeEbook() && state.tab === 'ebooks') closeEbookTab(); else if (state.doc) closeDocTab(state.doc.id); return;
    }
    if (e.key === 'Tab') {
      if (!state.docs.length) return; e.preventDefault(); e.stopPropagation();
      let idx = state.docs.findIndex(d => state.doc && state.doc.id === d.id); idx = (idx + (e.shiftKey ? -1 : 1) + state.docs.length) % state.docs.length; openDocTab(state.docs[idx].id);
    }
  }, true);
  renderTabs();
})();
