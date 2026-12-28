/* 墨衡 5.2 · 合并组装台文件管理与右键删除
 * 只管理“组装台来源列表 / 已选页面 / 最终页序”，从不删除磁盘原件或其他工作区的文档会话。
 * 提供：来源文件多选与批量移除、清空来源（可恢复）、清空最终页序、右键菜单（来源/页面/最终页序）。
 */
(() => {
  'use strict';
  const escA = s => esc(String(s ?? ''));
  const ensure = m => { if (!(m.removedIds instanceof Set)) m.removedIds = new Set(m.removedIds || []); if (!(m.checkedDocs instanceof Set)) m.checkedDocs = new Set(m.checkedDocs || []); };
  const visibleDocs = () => { const m = state.merge; ensure(m); return state.docs.filter(d => !m.removedIds.has(d.id)); };
  const docTitle = d => { const t = d && d.title ? d.title : '未命名'; return t.length > 22 ? t.slice(0, 21) + '…' : t; };

  function dropItemsFor(ids) {
    const m = state.merge, set = new Set(ids), before = m.items.length;
    m.items = m.items.filter(it => !set.has(it.doc_id));
    m.items.forEach((it, i) => it.order = i);
    m.selected = new Set(Array.from(m.selected || []).filter(k => m.items.some(it => it.key === k)));
    return before - m.items.length;
  }
  function removeDocs(ids, opts = {}) {
    const m = state.merge; ensureMergeItems(m);
    const uniq = Array.from(new Set((ids || []).filter(id => state.docs.some(d => d.id === id))));
    if (!uniq.length) return { removed: 0, pages: 0 };
    const titles = uniq.map(id => docById(id)?.title || '未命名');
    uniq.forEach(id => { m.removedIds.add(id); m.checkedDocs.delete(id); });
    const pages = dropItemsFor(uniq);
    if (uniq.includes(m.activeId)) {
      m.picked = new Set(); m.anchor = null;
      const next = visibleDocs()[0]; m.activeId = next ? next.id : '';
    }
    renderMergeView();
    if (!opts.silent) {
      const label = uniq.length === 1 ? `《${titles[0]}》` : `${uniq.length} 个来源文档`;
      toast(`已从组装台移除${label}${pages ? `，并移除其在最终页序中的 ${pages} 页` : ''}；本地文档与原件仍保留，可用“恢复已移除”找回`, 'ok', 5400);
    }
    return { removed: uniq.length, pages };
  }
  function removeChecked() {
    const m = state.merge; ensureMergeItems(m);
    const ids = Array.from(m.checkedDocs || []);
    if (!ids.length) { toast('请先勾选要移除的来源文件', 'error'); return; }
    removeDocs(ids);
  }
  function clearSources() {
    const m = state.merge; ensureMergeItems(m);
    const ids = visibleDocs().map(d => d.id);
    if (!ids.length) { toast('来源文档已经是空的', 'ok', 1800); return; }
    const r = removeDocs(ids, { silent: true });
    toast(`已清空 ${r.removed} 个来源文档${r.pages ? `，并移除最终页序中的 ${r.pages} 页` : ''}；本地文档与原件仍保留，可用“恢复已移除”找回`, 'ok', 5400);
  }
  function restoreSources() {
    const m = state.merge; ensureMergeItems(m);
    const n = m.removedIds.size;
    if (!n) { toast('没有已移除的来源可恢复', 'ok', 1800); return; }
    m.removedIds.clear(); m.checkedDocs.clear(); m.picked.clear(); m.anchor = null;
    if (!docById(m.activeId)) { const first = state.docs[0]; m.activeId = first ? first.id : ''; }
    renderMergeView(); toast(`已恢复 ${n} 个来源文档到组装台`, 'ok');
  }
  function clearSequence(showToast = true) {
    const m = state.merge; ensureMergeItems(m);
    const n = m.items.length;
    if (!n) { if (showToast) toast('最终页序已经是空的', 'ok', 1800); return 0; }
    m.items = []; m.selected.clear();
    if (showToast) toast(`已清空最终页序（${n} 页）；来源文档和已选页保留`, 'ok');
    renderMergeView(); return n;
  }
  function removeSelected(showToast = true) {
    const m = state.merge; ensureMergeItems(m);
    const keys = new Set(Array.from(m.selected || []));
    const sel = m.items.filter(it => keys.has(it.key));
    if (!sel.length) return 0;
    m.items = m.items.filter(it => !keys.has(it.key)); m.items.forEach((it, i) => it.order = i); m.selected.clear();
    if (showToast) toast(`已从最终页序移除 ${sel.length} 页`, 'ok');
    renderMergeView(); return sel.length;
  }
  window.mergeRemoveDocs = removeDocs;
  window.mergeRemoveChecked = removeChecked;
  window.mergeClearSources = clearSources;
  window.mergeRestoreSources = restoreSources;
  window.mergeClearSequence = clearSequence;
  window.mergeRemoveSelected = removeSelected;

  window.renderMergeView = function renderMergeViewV52() {
    const el = $('#view-merge'); if (!el) return;
    const m = state.merge; ensure(m);
    ensureMergeItems(m); normalizeMergeSelection(m);
    const ci = mergePreviewInfo(), items = ensureMergeItems(m), visible = visibleDocs();
    const d = docById(m.activeId), pages = d ? ((d.pages || []).map(p => p.index).length ? d.pages.map(p => p.index) : Array.from({ length: d.page_count || 1 }, (_, i) => i)) : [];
    const total = items.length, seqDocs = new Set(items.map(it => it.doc_id)), duplicates = total - seqDocs.size;
    const removedCount = m.removedIds.size, checkedCount = m.checkedDocs.size;
    const allChecked = visible.length > 0 && visible.every(x => m.checkedDocs.has(x.id));
    const docItems = visible.map(x => {
      const n = items.filter(it => it.doc_id === x.id).length;
      return `<option value="${x.id}" ${x.id === m.activeId ? 'selected' : ''}>${esc(x.title)}${n ? ` · 页序中 ${n} 页` : ''}</option>`;
    }).join('');
    const sourceCards = visible.map(x => {
      const n = items.filter(it => it.doc_id === x.id).length, checked = m.checkedDocs.has(x.id), active = x.id === m.activeId;
      return `<div class="merge-doc ${active ? 'active' : ''} ${checked ? 'checked' : ''}" data-action="merge-doc-select" data-id="${x.id}" title="单击切换当前来源；右键可移除">
        <button type="button" class="merge-doc-check ${checked ? 'on' : ''}" data-action="merge-doc-check" data-id="${x.id}" role="checkbox" aria-checked="${checked}" aria-label="选择来源 ${escA(x.title)}" title="勾选后可批量移除">${checked ? ico('check', 12) : ''}</button>
        <div class="merge-doc-cover"><img loading="lazy" src="/api/docs/${x.id}/thumb/0?r=${encodeURIComponent(x._rev || x.updated_at)}" alt=""></div>
        <div class="merge-doc-copy"><b title="${escA(x.title)}">${esc(x.title)}</b><span>${x.page_count} 页 · v${x.current_version || 1}${n ? ` · 页序中 ${n} 页` : ''}</span></div>
        <button type="button" class="merge-doc-more" data-action="merge-doc-menu" data-id="${x.id}" title="更多操作（也可鼠标右键）" aria-label="更多 ${escA(x.title)}">⋯</button>
        <button type="button" class="merge-doc-del" data-action="merge-remove-doc" data-id="${x.id}" title="从组装台移除来源（本地文档保留）" aria-label="移除 ${escA(x.title)}">${ico('trash', 13)}<span>移除</span></button>
      </div>`;
    }).join('');
    const pageHTML = d ? pages.map(i => mergeSourceThumb(d, i, m.picked.has(i))).join('') : '';
    const seqHTML = items.map((it, idx) => seqThumb(it, idx, m.selected.has(it.key), ci)).join('');
    el.innerHTML = `<div class="mgr-head"><div><div class="eyebrow">ASSEMBLY WORKBENCH</div><h1>多文档合并组装</h1><p>把多个文件拖到这里；先选来源页面，再在右侧自由拖动排序。每个文件、每一页都保持独立可控。</p></div><div class="merge-guide"><span class="guide-step"><b>01</b> 添加文件</span><span class="guide-line"></span><span class="guide-step"><b>02</b> 选择页面</span><span class="guide-line"></span><span class="guide-step"><b>03</b> 拖拽排顺序</span><span class="guide-line"></span><span class="guide-step accent"><b>04</b> 生成文档</span></div></div>
      <div class="merge-titlebar"><label for="mergeTitle">合并后的文档名称</label><input id="mergeTitle" class="input" maxlength="80" value="${esc(m.title || '合并文档')}" placeholder="输入新文档名称"><span class="muted">新文档会另存为一个独立版本，来源文件保持不变。</span></div>
      <div class="merge-grid">
        <aside class="merge-library"><div class="mg-col-head"><div><h3>来源文档</h3><span class="muted">选择要抽取页面的文件</span></div><button class="btn primary sm" data-action="merge-open-files">${ico('plus', 15)} 添加文档</button></div>
          <div class="lib-actions"><button class="btn xs" data-action="merge-open-folder">${ico('folder', 13)} 文件夹</button><button class="btn xs" data-action="merge-open-task">${ico('plus', 13)} 新建空文档</button><span class="spacer"></span><button class="mini-link" data-action="set-tab" data-tab="read">阅读当前文档 →</button></div>
          <div class="lib-manage"><button type="button" class="merge-checkall ${allChecked ? 'on' : ''}" data-action="merge-check-all" ${disabledIf(!visible.length)} title="全选或取消全选来源文件">${ico('check', 12)} ${allChecked ? '取消全选' : '全选文件'}</button><span class="lib-count">${visible.length ? `${visible.length} 个来源${checkedCount ? ` · 已选 ${checkedCount}` : ''}` : '暂无来源'}</span><button type="button" class="btn xs ghost-danger" data-action="merge-remove-checked" ${disabledIf(!checkedCount)} title="从组装台移除勾选的来源，本地文档保留">${ico('trash', 13)} 移除所选${checkedCount ? `（${checkedCount}）` : ''}</button><button type="button" class="btn xs ghost-danger" data-action="merge-clear-sources" ${disabledIf(!visible.length)} title="清空组装台中的全部来源，本地文档保留且可恢复">${ico('close', 13)} 清空来源</button></div>
          ${visible.length > 1 ? `<div class="lib-list"><select id="mergeDocSelect" class="input lib-select" aria-label="选择来源文档">${docItems}</select></div>` : ''}
          <div class="lib-list merge-source-list" id="mergeSourceList">${sourceCards || `<div class="lib-empty merge-source-empty"><b>组装台没有来源文档</b><span>把 PDF / Office / CAD / 图片拖进来，或点右上角“添加文档”。</span><div class="merge-empty-actions"><button class="btn xs primary" data-action="merge-open-files">${ico('folder', 13)} 添加文档</button>${removedCount ? `<button class="btn xs" data-action="merge-restore-sources">${ico('refresh', 13)} 恢复已移除（${removedCount}）</button>` : ''}</div></div>`}</div>
          <div class="lib-footnote">${ico('info', 12)} 右键来源可快速移除；勾选多个文件后可批量删除。只整理组装台，本地文档会话与原件保留。</div>
        </aside>
        <main class="merge-pages"><div class="mg-col-head"><div><h3>${d ? esc(d.title) : '页面选择'}</h3><span class="muted">${d ? `共 ${pages.length} 页；可单选、多选或间隔选择` : '请先添加或选择文档'}</span></div>${d ? `<div class="sel-status">已选 <b>${m.picked.size}</b> 页</div>` : ''}</div>
          <div class="pick-toolbar"><div class="tool-group"><button class="btn xs" data-action="merge-pick-none" ${disabledIf(!d || !m.picked.size)} title="清空当前文件已选页面">清空已选</button><button class="btn xs" data-action="merge-pick-all" ${disabledIf(!d)}>全选</button><button class="btn xs" data-action="merge-pick-odd" ${disabledIf(!d)}>奇数页</button><button class="btn xs" data-action="merge-pick-even" ${disabledIf(!d)}>偶数页</button></div><div class="tool-group"><span class="tool-label">${ico('layers', 13)} 缩略图缩放</span><input id="libSizeSlider" class="range" type="range" min="84" max="182" step="8" value="${m.libSize}" aria-label="来源缩略图大小"></div></div>
          <div class="pick-lab">${ico('info', 14)} 单击页面选择或取消；右键页面可取消或清空已选；选好后点「加入右侧顺序」。</div>
          <div class="pick-grid-scroll" id="pickGrid">${pageHTML ? `<div class="pick-grid" style="grid-template-columns:repeat(auto-fill,minmax(${ci.w}px,1fr))">${pageHTML}</div>` : `<div class="empty-state compact"><div class="big-ico">${ico('image', 27)}</div><h3>${visible.length ? '从左侧选择来源文档' : '把 PDF 或其他文档拖到合并台'}</h3><p>${visible.length ? '左侧勾选可批量移除来源；点击文件切换后，在本栏挑选要加入的页面。' : '也可以点左上角「添加文档」。支持一次拖入多个文件；Word、Excel、PPT、CAD、图片等会在添加时自动转换为 PDF。'}</p><button class="btn" data-action="merge-open-files">${ico('folder', 14)} 添加文档</button></div>`}</div>
          <div class="pick-footer"><span>${d ? `当前文件第 ${pages.length} 页可挑选` : '来源页面会出现在这里'}</span><button class="btn accent" data-action="merge-add-picked" ${disabledIf(!m.picked.size)}>${ico('plus', 15)} 加入右侧顺序（${m.picked.size}）</button></div>
        </main>
        <section class="merge-sequence"><div class="mg-col-head"><div><h3>最终页序</h3><span class="muted">拖动缩略图排序；右键可移除选中页</span></div><button class="btn xs ghost-danger" data-action="merge-clear-seq" ${disabledIf(!total)} title="清空最终页序；来源文档与已选页保留">${ico('close', 12)} 清空页序</button></div>
          <div class="seq-summary"><div class="seq-stat"><b>${total}</b><span>总计页面</span></div><div class="seq-stat"><b>${seqDocs.size}</b><span>来源文档</span></div><div class="seq-stat"><b>${duplicates}</b><span>重复页 ${duplicates ? '<i class="ok-dot">保持</i>' : ''}</span></div></div>
          <div class="seq-toolbar"><div class="tool-group"><button class="btn xs" data-action="merge-seq-all" ${disabledIf(!total)}>${total && m.selected.size === total ? '取消全选' : '全选'}</button><button class="btn xs" data-action="merge-seq-duplicate" ${disabledIf(!m.selected.size)}>复制选中</button><button class="btn xs ghost-danger" data-action="merge-remove-selected" ${disabledIf(!m.selected.size)}>${ico('trash', 12)} 移除选中（${m.selected.size}）</button></div><div class="tool-group"><span class="tool-label">${ico('layers', 13)} 缩略图缩放</span><input id="seqSizeSlider" class="range" type="range" min="112" max="210" step="8" value="${m.seqSize}" aria-label="最终页序缩略图大小"></div></div>
          <div id="seqDrop" class="sequence-drop" data-dropzone="seq">${seqHTML ? `<div class="seq-grid">${seqHTML}</div><div class="seq-tail">${ico('move', 14)} 拖到任意两项之间即可重排；右键单页或选中多页可移除，清空页序不会删除来源文档</div>` : `<div class="seq-empty"><div class="seq-empty-art">${ico('layers', 29)}</div><b>最终页序还是空的</b><span>先在左侧挑页，再点「加入右侧顺序」；也可以右键来源或页面管理</span><button class="btn xs primary" data-action="merge-add-picked" ${disabledIf(!m.picked.size)}>${ico('plus', 12)} 加入当前已选页面</button></div>`}</div>
          <div class="seq-footer"><div class="seq-hint">${ico('move', 14)} <span>页面可以来自同一文件多次；拖拽即可重排</span></div><button class="btn accent big-wide" data-action="merge-generate" ${disabledIf(!total)}>${ico('merge', 17)} 生成合并文档（${total} 页）</button></div>
        </section>
      </div>`;
    if (typeof renderRibbon === 'function') renderRibbon();
  };

  // ── 右键菜单 ─────────────────────────────────────────────────
  function hideCtx() { document.querySelectorAll('.merge-ctx-menu').forEach(n => n.remove()); }
  function showCtx(x, y, title, items) {
    hideCtx();
    const menu = document.createElement('div'); menu.className = 'merge-ctx-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', title);
    menu.innerHTML = `<div class="merge-ctx-title">${esc(title)}</div>` + items.map(it => `<button type="button" class="merge-ctx-item ${it.danger ? 'danger' : ''}" role="menuitem" data-merge-ctx="${it.act}" data-id="${escA(it.id || '')}" data-index="${it.index ?? ''}">${it.icon ? ico(it.icon, 14) : ''}<span>${esc(it.label)}</span></button>`).join('');
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect(), left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
    menu.style.left = left + 'px'; menu.style.top = top + 'px';
  }
  document.addEventListener('contextmenu', e => {
    if (state.tab !== 'merge') return;
    const root = e.target.closest('#view-merge'); if (!root) return;
    const m = state.merge; ensureMergeItems(m);
    const seq = e.target.closest('.seq-item');
    if (seq && root.contains(seq)) {
      e.preventDefault();
      const key = seq.dataset.key;
      if (!m.selected.has(key)) { m.selected = new Set([key]); renderMergeView(); }
      const count = Math.max(1, m.selected.size);
      showCtx(e.clientX, e.clientY, '最终页序', [
        { act: 'remove-seq', label: `移除选中（${count} 页）`, danger: true, icon: 'trash' },
        { act: 'clear-seq', label: '清空全部最终页序', danger: true, icon: 'close' },
        { act: 'select-all-seq', label: m.selected.size === m.items.length ? '取消全选页序' : '全选最终页序', icon: 'check' }
      ]);
      return;
    }
    const doc = e.target.closest('.merge-doc');
    if (doc && root.contains(doc)) {
      e.preventDefault();
      const id = doc.dataset.id, d = docById(id), multi = m.checkedDocs.has(id) && m.checkedDocs.size > 1, count = multi ? m.checkedDocs.size : 1;
      const items = [{ act: 'remove-doc', id, label: multi ? `移除所选来源（${count} 个）` : `移除来源《${docTitle(d)}》`, danger: true, icon: 'trash' }, { act: 'clear-sources', label: '清空全部来源文档', danger: true, icon: 'close' }];
      if (m.removedIds.size) items.push({ act: 'restore-sources', label: `恢复已移除（${m.removedIds.size}）`, icon: 'refresh' });
      showCtx(e.clientX, e.clientY, '来源文档', items);
      return;
    }
    const thumb = e.target.closest('.lib-thumb');
    if (thumb && root.contains(thumb)) {
      e.preventDefault();
      const index = Number(thumb.dataset.index), picked = m.picked.has(index);
      showCtx(e.clientX, e.clientY, '来源页面', [
        { act: 'thumb-toggle', index, label: picked ? '取消选择此页' : '选择此页', icon: 'check' },
        { act: 'pick-none', label: '清空当前文件已选页面', danger: true, icon: 'close' }
      ]);
    }
  }, true);

  // 菜单动作（capture 阶段，先于普通动作处理器）
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-merge-ctx]');
    if (btn) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      const act = btn.dataset.mergeCtx, m = state.merge; hideCtx(); ensureMergeItems(m);
      if (act === 'remove-seq') removeSelected(true);
      else if (act === 'clear-seq') clearSequence(true);
      else if (act === 'select-all-seq') { if (m.selected.size === m.items.length) m.selected.clear(); else m.selected = new Set(m.items.map(it => it.key)); renderMergeView(); }
      else if (act === 'remove-doc') { if (m.checkedDocs.has(btn.dataset.id) && m.checkedDocs.size > 1) removeChecked(); else removeDocs([btn.dataset.id]); }
      else if (act === 'clear-sources') clearSources();
      else if (act === 'restore-sources') restoreSources();
      else if (act === 'thumb-toggle') { const i = Number(btn.dataset.index), d = docById(m.activeId), limit = d ? ((d.pages || []).length || d.page_count || 1) : 0; if (m.picked.has(i)) m.picked.delete(i); else if (i >= 0 && i < limit) m.picked.add(i); renderMergeView(); }
      else if (act === 'pick-none') { if (m.picked.size) { m.picked.clear(); renderMergeView(); toast('已清空当前文件的已选页面', 'ok', 2200); } }
      return;
    }
    hideCtx();
  }, true);

  const NEW_ACTIONS = new Set(['merge-doc-select', 'merge-doc-check', 'merge-check-all', 'merge-remove-checked', 'merge-clear-sources', 'merge-restore-sources', 'merge-remove-doc', 'merge-doc-menu', 'merge-clear-seq', 'merge-remove-selected']);
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-action]'); if (!t || t.disabled) return;
    const act = t.dataset.action; if (!NEW_ACTIONS.has(act)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const m = state.merge; ensureMergeItems(m); normalizeMergeSelection(m);
    if (act === 'merge-doc-menu') {
      const id = t.dataset.id, d = docById(id); if (!d) return;
      const r = t.getBoundingClientRect(), multi = m.checkedDocs.has(id) && m.checkedDocs.size > 1, count = multi ? m.checkedDocs.size : 1;
      const items = [{ act: 'remove-doc', id, label: multi ? `移除所选来源（${count} 个）` : `移除来源《${docTitle(d)}》`, danger: true, icon: 'trash' }, { act: 'clear-sources', label: '清空全部来源文档', danger: true, icon: 'close' }];
      if (m.removedIds.size) items.push({ act: 'restore-sources', label: `恢复已移除（${m.removedIds.size}）`, icon: 'refresh' });
      showCtx(r.left, r.bottom + 4, '来源文档', items);
      return;
    }
    hideCtx();
    if (act === 'merge-doc-select') {
      const id = t.dataset.id; if (!id || !docById(id)) return;
      if (m.activeId !== id) { m.activeId = id; m.picked.clear(); m.anchor = null; }
      renderMergeView();
    } else if (act === 'merge-doc-check') {
      const id = t.dataset.id; if (!docById(id)) return;
      if (m.checkedDocs.has(id)) m.checkedDocs.delete(id); else m.checkedDocs.add(id);
      renderMergeView();
    } else if (act === 'merge-check-all') {
      const vis = visibleDocs(); const all = vis.length && vis.every(x => m.checkedDocs.has(x.id));
      m.checkedDocs = all ? new Set() : new Set(vis.map(x => x.id)); renderMergeView();
    } else if (act === 'merge-remove-checked') removeChecked();
    else if (act === 'merge-clear-sources') clearSources();
    else if (act === 'merge-restore-sources') restoreSources();
    else if (act === 'merge-remove-doc') removeDocs([t.dataset.id]);
    else if (act === 'merge-clear-seq') clearSequence(true);
    else if (act === 'merge-remove-selected') removeSelected(true);
  }, true);

  window.addEventListener('keydown', e => { if (e.key === 'Escape') hideCtx(); }, true);
  window.addEventListener('resize', hideCtx);
  window.addEventListener('blur', hideCtx);
})();
