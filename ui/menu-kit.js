/* 墨衡 PDF 5.8.2 · 通用下拉菜单组件（供套件导航与功能区使用）
 * 用法：
 *   <span class="moh-dd">
 *     <button class="moh-dd-btn ..." data-moh-menu-btn>标签 ▾</button>
 *     <span class="moh-dd-menu"> ... <button class="moh-menu-item">…</button> ... </span>
 *   </span>
 * 菜单固定定位到视口（不受 ribbon 横向滚动 / overflow 裁切）；点击外部、Esc、滚动、缩放自动关闭。
 */
(() => {
  'use strict';
  const closeAll = () => document.querySelectorAll('.moh-dd.open').forEach(d => d.classList.remove('open'));
  function positionMenu(dd) {
    const btn = dd.querySelector(':scope > [data-moh-menu-btn]');
    const menu = dd.querySelector(':scope > .moh-dd-menu');
    if (!btn || !menu) return;
    const r = btn.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.left = '0px'; menu.style.top = '0px'; menu.style.visibility = 'hidden';
    const mw = menu.offsetWidth || 240, mh = menu.offsetHeight || 200;
    let left = Math.min(r.left, window.innerWidth - mw - 10); left = Math.max(8, left);
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - mh - 10);
    menu.style.left = left + 'px'; menu.style.top = top + 'px'; menu.style.visibility = 'visible';
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('[data-moh-menu-btn]');
    if (btn) {
      e.preventDefault(); e.stopPropagation();
      const dd = btn.closest('.moh-dd');
      const wasOpen = dd.classList.contains('open');
      closeAll();
      if (!wasOpen) { dd.classList.add('open'); positionMenu(dd); }
      return;
    }
    // 点击任何菜单项或外部区域：先收起菜单，不阻止事件继续传给已有的 data-action / data-suite-tab / data-suite-act 处理器
    closeAll();
  }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); }, true);
  window.addEventListener('resize', closeAll);
  window.addEventListener('scroll', closeAll, true);
  document.addEventListener('pointerdown', e => { if (!(e.target.closest && e.target.closest('.moh-dd'))) closeAll(); }, true);

  window.MohMenus = {
    closeAll,
    dropdown(iconName, label, innerHtml, cls = '') {
      return `<span class="moh-dd"><button type="button" class="rib-btn moh-dd-btn ${cls}" data-moh-menu-btn aria-haspopup="menu" title="${esc(String(label))}">${ico(iconName)}<span>${esc(String(label))} ▾</span></button><span class="moh-dd-menu" role="menu">${innerHtml}</span></span>`;
    },
    item(label, attrs = '', iconName = 'spark') {
      return `<button type="button" class="moh-menu-item" role="menuitem" ${attrs}>${ico(iconName, 15)}<span>${esc(String(label))}</span></button>`;
    },
    sep() { return '<div class="moh-menu-sep"></div>'; },
  };
})();
