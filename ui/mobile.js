/* 墨衡 PDF 3.0 · 多端触控与视口适配
 * - 用 visualViewport 同步 --app-h，处理移动浏览器地址栏、软键盘与横竖屏切换
 * - PDF 页：点按文字块选中整段 → 触控操作条（复制 / 翻译 / 清除）；左右轻扫翻页
 * - 电子书：系统原生选字后触发翻译浮签；上下滚动保持原生惯性
 * - 仅 HTTPS/localhost 注册 PWA Service Worker；API 与文档永不缓存
 */
(() => {
  'use strict';
  const root = document.documentElement;
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)');
  let lastWidth = window.innerWidth;
  let selectedText = '';
  let bar = null;
  let hintTimer = null;

  function syncViewport(orientationChanged = false) {
    const vv = window.visualViewport;
    const h = Math.round((vv && vv.height) || window.innerHeight || root.clientHeight);
    root.style.setProperty('--app-h', h + 'px');
    root.classList.toggle('touch-ui', !!(coarse && coarse.matches) || navigator.maxTouchPoints > 0);
    root.classList.toggle('standalone-pwa', window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    const w = Math.round((vv && vv.width) || window.innerWidth);
    if ((Math.abs(w - lastWidth) > 2 || orientationChanged) && typeof state !== 'undefined' && state.fit && ['read', 'pages'].includes(state.tab) && typeof syncPage === 'function') {
      clearTimeout(syncViewport._timer);
      syncViewport._timer = setTimeout(() => { try { syncPage(); } catch (_) {} }, 180);
    }
    lastWidth = w;
  }
  window.addEventListener('resize', () => syncViewport(false), { passive: true });
  window.addEventListener('orientationchange', () => { syncViewport(true); setTimeout(() => syncViewport(true), 240); }, { passive: true });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => syncViewport(false), { passive: true });
  syncViewport(true);

  function removeBar() {
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = null; selectedText = '';
  }
  function showHint(text) {
    let el = document.getElementById('touchHint'); if (el) el.remove();
    el = document.createElement('div'); el.id = 'touchHint'; el.className = 'touch-hint'; el.textContent = text;
    document.body.appendChild(el); clearTimeout(hintTimer); hintTimer = setTimeout(() => { if (el.isConnected) el.remove(); }, 1500);
  }
  async function copySelected(text) {
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (_) {}
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (_) { return false; }
  }
  function showBar(text) {
    selectedText = text; removeBar(); selectedText = text;
    bar = document.createElement('div'); bar.id = 'touchBar'; bar.className = 'touch-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', '触控选字操作');
    bar.innerHTML = `<span class="tb-grip" aria-hidden="true">⋮⋮</span><button type="button" class="tb-copy" data-touch="copy">${typeof ico === 'function' ? ico('copy', 15) : ''}<span>复制文字</span></button><button type="button" class="primary" data-touch="translate">${typeof ico === 'function' ? ico('wand', 15) : ''}<span>翻译</span></button><button type="button" class="tb-clear" data-touch="clear" aria-label="清除选择">${typeof ico === 'function' ? ico('close', 15) : '×'}</button>`;
    bar.addEventListener('click', async e => {
      const b = e.target.closest('[data-touch]'); if (!b) return;
      const act = b.dataset.touch, text = selectedText;
      if (act === 'copy') { const ok = await copySelected(text); if (typeof toast === 'function') toast(ok ? `已复制选中的 ${text.length} 个字符` : '复制未完成，可长按文字使用系统复制', ok ? 'ok' : 'error'); }
      else if (act === 'translate' && text) { removeBar(); if (window.MohTranslate) { window.MohTranslate.open(text, false); await window.MohTranslate.translate(text, 'selection'); } }
      else if (act === 'clear') { try { window.getSelection()?.removeAllRanges(); } catch (_) {} removeBar(); }
    });
    document.body.appendChild(bar);
  }
  function selectSpan(span) {
    try {
      const range = document.createRange(); range.selectNodeContents(span); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      const text = String(sel.toString() || '').replace(/\u00a0/g, ' ').trim(); if (text) showBar(text);
    } catch (_) {}
  }

  let gesture = null;
  const stage = () => document.getElementById('pageStage');
  function isBlocked(target) {
    return !!(target && target.closest && target.closest('#trDrawer,#trBubble,#modalRoot,#busy:not([hidden]),#touchBar,input,textarea,select'));
  }
  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { gesture = null; return; }
    if (!e.target.closest || !e.target.closest('#pageStage')) { gesture = null; return; }
    if (isBlocked(e.target) || state.tab !== 'read' || !state.doc || state.busy) { gesture = null; return; }
    if (bar && !e.target.closest('#touchBar')) removeBar();
    const t = e.touches[0]; gesture = { x: t.clientX, y: t.clientY, at: performance.now(), target: e.target };
  }, { passive: true });
  document.addEventListener('touchend', e => {
    const g = gesture; gesture = null; if (!g || !e.changedTouches || !e.changedTouches.length) return;
    if (state.tab !== 'read' || !state.doc || state.busy || document.querySelector('#modalRoot .modal-card')) return;
    const t = e.changedTouches[0], dx = t.clientX - g.x, dy = t.clientY - g.y, dt = performance.now() - g.at;
    if (Math.hypot(dx, dy) < 14 && dt < 650) {
      const span = g.target.closest && g.target.closest('.text-layer span');
      if (span) { e.preventDefault(); selectSpan(span); showHint('已选中整段 · 可复制或翻译，左右轻扫翻页'); }
      return;
    }
    // 保持原生横向平移能力：只有适应页面（无横向滚动）时才把手势当翻页。
    if (state.fit && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.65 && dt < 900) {
      const next = dx < 0 ? state.page + 1 : state.page - 1;
      if (next >= 0 && next < state.doc.page_count) { removeBar(); goToPage(next); showHint(`第 ${next + 1} / ${state.doc.page_count} 页 · ${dx < 0 ? '向左轻扫' : '向右轻扫'}`); }
      else showHint(dx < 0 ? '已经是最后一页' : '已经是第一页');
    }
  }, { passive: false });
  document.addEventListener('touchcancel', () => { gesture = null; }, { passive: true });

  // 电子书：系统原生选字后，让翻译组件显示「翻译选区」浮签。
  document.addEventListener('touchend', e => {
    if (state.tab !== 'ebooks' || !e.changedTouches || e.changedTouches.length !== 1) return;
    const target = e.target; if (!target || !target.closest || !target.closest('.ebook-content')) return;
    const t = e.changedTouches[0];
    setTimeout(() => {
      const sel = window.getSelection(); const text = sel ? String(sel.toString() || '').trim() : '';
      if (text.length > 0) { try { target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: t.clientX, clientY: t.clientY })); } catch (_) {} }
    }, 80);
  }, { passive: true });

  // 视口变化时如果触控条还在但选区已被系统清除，及时收起，避免遮挡内容。
  document.addEventListener('selectionchange', () => {
    if (!bar) return; const text = window.getSelection() ? String(window.getSelection().toString() || '').trim() : '';
    if (!text && document.activeElement !== bar) setTimeout(() => { if (bar && !String(window.getSelection()?.toString() || '').trim()) removeBar(); }, 220);
  });

  // PWA：仅安全上下文注册；不缓存 /api 或任何文档内容。
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/service-worker.js').catch(() => {}); });
  }
  // 主屏幕快捷方式（?tab=...）在首次可交互后跳转。
  setTimeout(() => {
    try {
      const tab = new URLSearchParams(location.search).get('tab');
      if (tab && ['read', 'pages', 'cad', 'merge', 'convert', 'compare', 'editorial', 'ebooks', 'tools'].includes(tab) && typeof switchTab === 'function') {
        if (tab !== 'read' && !document.querySelector('#busy:not([hidden])')) switchTab(tab);
        history.replaceState(null, '', location.pathname);
      }
    } catch (_) {}
  }, 520);
  window.MohMobile = { _state: { get barText() { return selectedText; }, get hasBar() { return !!bar; } }, selectSpan, removeBar, syncViewport };
})();
