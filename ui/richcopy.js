/* 墨衡 5.3 · 保真复制 / 框选复制 / 直接修改 PDF 文字
 * 参考 PyMuPDF find_tables 与开源表格提取实践：有边框的页面生成 HTML<table> + TSV，
 * 无表格区域输出高清 PNG；原生宿主负责把 HTML/TSV/PNG 写入 Windows 剪贴板。
 */
(() => {
  'use strict';
  const native = !!(window.chrome && window.chrome.webview);
  const pending = new Map(); let clipSeq = 0;

  if (native) {
    window.chrome.webview.addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'clipboard-result' && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
        m.ok ? p.resolve() : p.reject(new Error(m.error || '系统剪贴板写入失败'));
      }
    });
  }
  function nativeClipboard(action, payload) {
    return new Promise((resolve, reject) => {
      if (!native) { reject(new Error('非原生窗口')); return; }
      const id = 'clip-' + (++clipSeq) + '-' + Date.now();
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('剪贴板桥超时')); }, 4500);
      pending.set(id, { resolve, reject, timer });
      window.chrome.webview.postMessage(Object.assign({ type: 'clipboard', id, action }, payload || {}));
    });
  }
  async function fallbackCopyHtml(html, text) {
    const onCopy = e => { try { e.preventDefault(); e.clipboardData.setData('text/html', html || ''); e.clipboardData.setData('text/plain', text || ''); } catch (_) {} };
    document.addEventListener('copy', onCopy, true);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    document.removeEventListener('copy', onCopy, true);
    return ok;
  }
  async function copyRich(data, label) {
    const html = data.html || '', text = data.text || data.tsv || '', tsv = data.tsv || '';
    if (!html && !text) { toast('没有可复制的内容', 'error'); return false; }
    try {
      if (native) await nativeClipboard('writeRich', { html, text, tsv });
      else if (navigator.clipboard && window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      else throw new Error('当前环境不支持富文本剪贴板');
      toast(`已复制${label || '富文本'}（HTML 表格 + TSV 文本，到 Word / Excel / WPS 可直接粘贴并保持行列）`, 'ok', 5200); return true;
    } catch (err) {
      if (await fallbackCopyHtml(html, text)) { toast(`已复制${label || '富文本'}（HTML 表格 + TSV 文本，保持行列结构）`, 'ok', 5200); return true; }
      toast('复制没有完成：' + (err.message || err), 'error', 5200); return false;
    }
  }
  async function copyImage(pngBase64, label) {
    try {
      if (native) await nativeClipboard('writeImage', { png: pngBase64 });
      else if (navigator.clipboard && window.ClipboardItem) {
        const bin = atob(pngBase64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
      } else throw new Error('当前环境不支持图片剪贴板');
      toast(`已复制${label || '图片'}（PNG 高清图，可粘贴到 Word / 微信 / 图片编辑器）`, 'ok', 4800); return true;
    } catch (err) { toast('图片复制没有完成：' + (err.message || err), 'error', 5200); return false; }
  }

  async function copyCurrentPageRich() {
    const d = state.doc; if (!d) { toast('请先打开文档', 'error'); return; }
    const page = state.page + 1;
    try {
      const r = await api(`/api/docs/${d.id}/rich?pages=${page}`);
      if (r.table_count > 0) { await copyRich(r, `第 ${page} 页（含 ${r.table_count} 个表格）`); return; }
      if (r.text && r.text.trim()) { await copyText(r.text, `第 ${page} 页`); return; }
      const img = await withBusy('正在把本页渲染为高清图片…', () => api(`/api/docs/${d.id}/clip`, { method: 'POST', body: { page: state.page, rect: [0.004, 0.004, 0.996, 0.996], dpi: 220 } }));
      await copyImage(img.png_base64, `第 ${page} 页图像`);
    } catch (err) { fail(err); }
  }
  async function copyAllTextRich() {
    const d = state.doc; if (!d) { toast('请先打开文档', 'error'); return; }
    try {
      const r = await withBusy('正在整理全文与表格结构…', () => api(`/api/docs/${d.id}/rich?pages=all`));
      if (r.table_count > 0) { await copyRich(r, `全文（${r.page_numbers.length} 页 · 含 ${r.table_count} 个表格）`); return; }
      if (r.text && r.text.trim()) { await copyText(r.text, '全文'); return; }
      toast('当前文档没有可选择的文字层；可框选页面复制图片，或先做 OCR 识别', 'error', 5000);
    } catch (err) { fail(err); }
  }
  window.copyCurrentPage = copyCurrentPageRich;
  window.copyAllText = copyAllTextRich;
  window.MohRich = { copyRich, copyImage, copyCurrentPageRich, copyAllTextRich, _state: { pending } };

  // ── 框选复制 ─────────────────────────────────────────────────
  let drag = null;
  function syncModes() {
    const region = !!state.regionMode && state.tab === 'read';
    const edit = !!state.editTextMode && state.tab === 'read';
    document.querySelectorAll('.page-surface').forEach(s => {
      s.classList.toggle('region-mode', region);
      s.classList.toggle('edit-text-mode', edit);
    });
    document.querySelectorAll('.region-hint').forEach(n => n.remove());
    if (!region) document.querySelectorAll('.region-selection').forEach(n => n.remove());
    const host = document.querySelector('#readerArea');
    if (region && host) {
      const n = document.createElement('div'); n.className = 'region-hint'; n.innerHTML = ico('select', 14) + '<span>框选要复制的图片或表格区域；松开鼠标即复制到系统剪贴板 · Esc 取消</span>';
      host.appendChild(n);
    }
    const rib = document.querySelector('#ribbon');
    if (rib) { const b = rib.querySelector('[data-action="copy-region-start"]'); if (b) b.classList.toggle('active', region); const e = rib.querySelector('[data-action="edit-text-start"]'); if (e) e.classList.toggle('active', edit); }
  }
  function setRegionMode(on) {
    if (on && !state.doc) { toast('请先打开文档', 'error'); return; }
    if (on && state.tab !== 'read') switchTab('read');
    state.regionMode = !!on; state.editTextMode = false; state.posMode = false; state.textPos = null;
    syncModes();
    if (on) toast('按住鼠标左键框选页面区域；松开即复制，Esc 取消', 'ok', 3200);
  }
  function startRegionDrag(e) {
    if (!state.regionMode || state.tab !== 'read' || e.button !== 0) return;
    const surf = e.target.closest && e.target.closest('#pageSurface'); if (!surf) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const r = surf.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left)), y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    const sel = document.createElement('div'); sel.className = 'region-selection'; sel.style.cssText = `left:${x}px;top:${y}px;width:0;height:0`; surf.appendChild(sel);
    drag = { surf, r, x0: x, y0: y, sel, pointerId: e.pointerId };
  }
  function moveRegionDrag(e) {
    if (!drag) return;
    e.preventDefault(); e.stopPropagation();
    const r = drag.r; const x = Math.max(0, Math.min(r.width, e.clientX - r.left)), y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    drag.x1 = x; drag.y1 = y;
    const l = Math.min(drag.x0, x), t = Math.min(drag.y0, y), w = Math.abs(x - drag.x0), h = Math.abs(y - drag.y0);
    drag.sel.style.left = l + 'px'; drag.sel.style.top = t + 'px'; drag.sel.style.width = w + 'px'; drag.sel.style.height = h + 'px';
  }
  async function endRegionDrag(e) {
    if (!drag) return;
    e.preventDefault(); e.stopPropagation();
    const d = drag; drag = null; const r = d.r;
    const x1 = d.x1 === undefined ? d.x0 : d.x1, y1 = d.y1 === undefined ? d.y0 : d.y1;
    const l = Math.min(d.x0, x1), t = Math.min(d.y0, y1), w = Math.abs(x1 - d.x0), h = Math.abs(y1 - d.y0);
    d.sel.remove();
    if (w < 6 || h < 6) { toast('框选区域太小，已取消；请拖出更大的范围', 'error', 3000); syncModes(); return; }
    const rect = [Math.max(0, l / r.width), Math.max(0, t / r.height), Math.min(1, (l + w) / r.width), Math.min(1, (t + h) / r.height)];
    state.regionMode = false; syncModes();
    const doc = state.doc; if (!doc) return;
    try {
      const res = await withBusy('正在按框选区域提取表格 / 图片…', () => api(`/api/docs/${doc.id}/clip`, { method: 'POST', body: { page: state.page, rect, dpi: 220 } }));
      if (res.kind === 'table' && res.html) await copyRich(res, `框选表格（第 ${res.page} 页 · ${res.tables} 个表格）`);
      else await copyImage(res.png_base64, `框选区域（第 ${res.page} 页 · ${res.width}×${res.height}）`);
    } catch (err) { fail(err); }
  }
  function cancelModes() {
    drag = null; document.querySelectorAll('.region-selection').forEach(n => n.remove());
    state.regionMode = false; state.editTextMode = false; syncModes();
  }

  // ── 直接修改 PDF 文字 ───────────────────────────────────────
  function openEditTextModal(sp) {
    const info = state.doc && state.doc.pages[state.page], lh = state.layout && state.layout.height || 792;
    const est = Math.max(6, Math.min(96, Math.round((sp.h / 100 * lh / 1.36) * 2) / 2));
    showModal(`${modalHead('EDIT PDF TEXT', '修改页面文字', '将重绘删除原位置文字并写入新内容；新文字支持中文与换行，内容为空表示删除该文字。修改进入工作副本的撤销链，原稿与历史版本保持不动。')}
      <form id="editTextForm" class="modal-body"><div class="field"><label>原文字 <small>${esc(fmtTime())}</small></label><input class="input readonly" readonly value="${esc(sp.text)}"></div>
      <div class="field"><label for="editTextInput">替换为 <small>可留空删除，最多 240 字</small></label><textarea id="editTextInput" class="input" maxlength="240" rows="3" placeholder="输入新的文字内容；清空后应用即删除原文字">${esc(sp.text)}</textarea></div>
      <div class="field-row"><div class="field"><label for="editTextFont">字体</label><select id="editTextFont" class="input"><option value="song">宋体</option><option value="hei" selected>黑体</option><option value="kai">楷体</option><option value="fang">仿宋</option><option value="yahei">微软雅黑</option><option value="deng">等线</option><option value="helv">西文无衬线 Helvetica</option><option value="tiro">西文衬线 Times</option></select></div><div class="field"><label for="editTextSize">字号 pt</label><input id="editTextSize" class="input" type="number" min="5.5" max="200" step="any" value="${est}"></div><div class="field"><label for="editTextColor">文字颜色</label><input id="editTextColor" class="input-color" type="color" value="#1f2937"></div></div>
      <div class="field-row"><div class="field"><label for="editTextRotate">文字方向</label><select id="editTextRotate" class="input"><option value="0">横排 0°</option><option value="90">竖排 90°</option><option value="180">倒转 180°</option><option value="270">竖排 270°</option></select></div><div class="field" style="display:flex;align-items:flex-end;gap:12px;padding-bottom:8px;font-size:13px"><label style="display:flex;gap:4px;align-items:center"><input id="editTextBold" type="checkbox"> 粗体</label><label style="display:flex;gap:4px;align-items:center"><input id="editTextItalic" type="checkbox"> 斜体</label><label style="display:flex;gap:4px;align-items:center"><input id="editTextUnderline" type="checkbox"> 下划线</label></div></div>
      <div class="modal-note">${ico('info', 14)} 修改作用于第 ${state.page + 1} 页；写入后自动刷新页面文字层，可撤销或另存为新版本。</div>
      <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('check', 15)} 应用修改</button></div></form>`, 'narrow');
  }
  document.addEventListener('submit', async e => {
    if (!e.target || e.target.id !== 'editTextForm') return;
    e.preventDefault(); e.stopPropagation();
    const d = state.doc, sp = window.__richEditSpan; if (!d || !sp) return;
    const text = (document.querySelector('#editTextInput')?.value || '').replace(/\r/g, '');
    const size = Number(document.querySelector('#editTextSize')?.value || 0) || undefined;
    const color = document.querySelector('#editTextColor')?.value || '#1F2937';
    const rect = [sp.x / 100, sp.y / 100, Math.max(0.006, sp.w / 100), Math.max(0.012, sp.h / 100)];
    const font = document.querySelector('#editTextFont')?.value || 'hei';
    const bold = !!document.querySelector('#editTextBold')?.checked;
    const italic = !!document.querySelector('#editTextItalic')?.checked;
    const underline = !!document.querySelector('#editTextUnderline')?.checked;
    const rotate = Number(document.querySelector('#editTextRotate')?.value || 0) || 0;
    try {
      const res = await withBusy(text.trim() ? '正在替换页面文字…' : '正在删除该段文字…', () => api(`/api/docs/${d.id}/text/edit`, { method: 'POST', body: { page: state.page, rect, text, size, color, font, bold, italic, underline, rotate } }));
      closeModal(); window.__richEditSpan = null; acceptInfo(res.document);
      toast(text.trim() ? '文字已修改并写入工作副本，可撤销或保存新版本' : '已删除该段文字并写入工作副本，可撤销或保存新版本', 'ok', 3600);
    } catch (err) { fail(err); }
  }, true);

  // ── 事件绑定 ─────────────────────────────────────────────────
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-action]'); if (!t || t.disabled) return;
    const act = t.dataset.action;
    if (act === 'copy-region-start') {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); setRegionMode(!state.regionMode);
    } else if (act === 'edit-text-start') {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      if (!state.doc) { toast('请先打开文档', 'error'); return; }
      if (state.tab !== 'read') switchTab('read');
      state.editTextMode = !state.editTextMode; state.regionMode = false; state.posMode = false; state.textPos = null;
      if (!state.editTextMode) { renderAll(); toast('已退出文字修改模式', 'ok', 1800); }
      else { renderAll(); toast('文字修改模式：点击页面上的任意一行文字，输入新内容并应用', 'ok', 3600); }
    }
  }, true);
  document.addEventListener('click', e => {
    if (!state.editTextMode || state.tab !== 'read' || !state.doc || !state.layout) return;
    const surf = e.target.closest && e.target.closest('#pageSurface'); if (!surf) return;
    const r = surf.getBoundingClientRect(); if (!r.width || !r.height) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const rx = (e.clientX - r.left) / r.width * 100, ry = (e.clientY - r.top) / r.height * 100;
    const sp = pickSpanAt(rx, ry);
    if (!sp) { toast('请点击有文字的位置（当前点击没有匹配到文字行）', 'error', 2600); return; }
    window.__richEditSpan = sp; openEditTextModal(sp);
  }, true);
  document.addEventListener('pointerdown', startRegionDrag, true);
  window.addEventListener('pointermove', moveRegionDrag, true);
  window.addEventListener('pointerup', endRegionDrag, true);
  window.addEventListener('pointercancel', e => { if (drag) { drag = null; syncModes(); } }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && (state.regionMode || drag)) { e.preventDefault(); e.stopPropagation(); cancelModes(); toast('已取消框选复制', 'ok', 1800); } }, true);

  const origSwitchTab = window.switchTab;
  window.switchTab = function (tab) {
    if (tab !== 'read') { state.regionMode = false; state.editTextMode = false; if (drag) { drag = null; document.querySelectorAll('.region-selection').forEach(n => n.remove()); } }
    return origSwitchTab.apply(this, arguments);
  };
  const prevRenderAll = window.renderAll;
  window.renderAll = function () {
    const r = prevRenderAll.apply(this, arguments);
    syncModes();
    return r;
  };
  window.MohRich.syncModes = syncModes;
  window.MohRich.cancelModes = cancelModes;
})();
