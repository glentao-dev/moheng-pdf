/* 墨衡 PDF 5.0 · 原生桌面外壳
 * 只增强窗口体验，不复制或替换任何文档引擎逻辑。
 * 功能：自定义标题栏、工作模式导航、首页案卷台、命令面板、沉浸阅读、侧栏折叠。
 */
(function () {
  'use strict';
  const nativeHost = !!(window.chrome && window.chrome.webview);
  const root = document.documentElement;
  if (nativeHost) root.classList.add('native-host');
  const q = sel => document.querySelector(sel);
  const escAttr = s => esc(String(s ?? ''));

  const RAIL_ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5M9.5 20v-6h5v6"/>',
    file: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H11l2 2h4.5A2.5 2.5 0 0 1 20 8.5v9A2.5 2.5 0 0 1 17.5 20h-11A2.5 2.5 0 0 1 4 17.5z"/><path d="M8 12h8M8 15.5h6"/>',
    suite: '<path d="M4 5h7v7H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 14h7v5H4z"/>',
    pages: '<rect x="4" y="3" width="13" height="18" rx="2"/><path d="M8 8h5M8 12h5M8 16h3"/><path d="M20 7v12a2 2 0 0 1-2 2"/>',
    merge: '<path d="M4 5h6v6H4zM14 5h6v6h-6zM9 13h6v6H9z"/><path d="M10 11v2m4-2v2M7 17v2h10v-2"/>',
    convert: '<path d="M4 7h13m0 0-3.5-3.5M17 7l-3.5 3.5"/><path d="M20 17H7m0 0 3.5-3.5M7 17l3.5 3.5"/>',
    compare: '<path d="M9 4H4v16h5M15 4h5v16h-5"/><path d="M9 9h6M9 15h6"/>',
    editorial: '<path d="m4 20 4.2-1 9.8-9.8a2.1 2.1 0 0 0-3-3L5.2 16z"/><path d="m13.5 7.5 3 3M4 20h5"/><path d="M14.2 4.6c2.8-.6 3-1.3 3.4-2.3"/>',
    books: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22z"/>',
    engine: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.87l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.16.38.36.72.6 1 .3.3.7.4 1.1.4h.1v4h-.1a1.7 1.7 0 0 0-1.7.6z"/>'
  };
  const railIcon = name => '<svg class="rail-ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (RAIL_ICONS[name] || RAIL_ICONS.home) + '</svg>';
  document.querySelectorAll('[data-rail-ico]').forEach(btn => {
    if (!btn.querySelector('.rail-ico')) btn.insertAdjacentHTML('afterbegin', railIcon(btn.dataset.railIco));
  });

  const TAB_META = {
    suite:   { eyebrow: 'MOHENG SUITE  /  ALL TOOLS', title: '一整套工具，都在手边。', desc: '主页 / 编辑 / 转换 / 页面管理 / 注释 / 视图 / 表单 / 保护 / 签章 / 共享 / 辅助 / 文档管理 / 录屏 / 论文 / 帮助 / AI / 格式' },
    file:    { eyebrow: 'FILE CENTER  /  00', title: '文件，从这里开始。', desc: '打开与文件浏览、打印、批量打印、发票、模板、索引、动作向导、皮肤与偏好设置' },
    read:    { eyebrow: 'READING DESK  /  01', title: '把文档，放在案头。', desc: '本地优先 · 以当前文档为中心' },
    pages:   { eyebrow: 'PAGE STUDIO  /  02', title: '一页一页，精修到位。', desc: '重排、旋转、删插与叠加文字，都可撤销' },
    cad:     { eyebrow: 'CAD STUDIO  /  06', title: '图纸在手，编辑自如。', desc: 'DXF / DWG 编辑 · 图层 · 墙门窗柱 · 批量出图' },
    merge:   { eyebrow: 'ASSEMBLY DESK  /  03', title: '取材多处，编排有序。', desc: '挑出需要的每一页，拼成一份新文档' },
    convert: { eyebrow: 'FORMAT ATELIER  /  04', title: '一份文档，多种去向。', desc: '文档、图片、电子表格与 CAD 格式互转' },
    compare: { eyebrow: 'PROOF & COMPARE  /  05', title: '把每一处修改，看清楚。', desc: '差异标在旧版副本，新版原件保持不动' },
    editorial:{ eyebrow: 'EDITORIAL INTELLIGENCE  /  06', title: '让每一处字句，都有依据。', desc: '253 条 tpl 国标审校规则 · 本地 / 远程模型智编 · 安全修订与报告' },
    ebooks:  { eyebrow: 'PRIVATE LIBRARY  /  07', title: '书在案头，字在心上。', desc: '本地书架 · 章节、书签与阅读进度长久保留' },
    tools:   { eyebrow: 'ENGINE ROOM  /  08', title: '内在有序，运转从容。', desc: '自适应调度、页缓存与本地文档工具' }
  };
  const isNative = () => nativeHost;
  function postWindow(action, extra) {
    if (!nativeHost) return;
    try { window.chrome.webview.postMessage(Object.assign({ type: 'window', action: action }, extra || {})); } catch (_) {}
  }
  function setFocus(on) {
    if (on && !state.doc) { toast('先打开一份文档，再进入沉浸阅读', 'error'); return; }
    if (on && state.tab !== 'read') switchTab('read');
    document.body.classList.toggle('focus-reading', !!on);
    const btn = q('[data-shell-action="focus"]');
    if (btn) { btn.classList.toggle('is-active', !!on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    // Re-measure fit-to-width after the reading canvas changes size.
    requestAnimationFrame(() => { if (state.doc && state.tab === 'read') syncPage(); });
  }
  function togglePanels() {
    document.body.classList.toggle('panels-collapsed');
    const btn = q('[data-shell-action="panels"]');
    if (btn) btn.classList.toggle('is-active', document.body.classList.contains('panels-collapsed'));
  }
  function syncChrome() {
    const tab = ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].includes(state.tab) ? state.tab : 'read';
    const meta = TAB_META[tab];
    document.body.dataset.tab = tab;
    document.body.classList.toggle('has-doc', !!state.doc);
    const ey = q('#contextEyebrow'), ti = q('#contextTitle'), de = q('#contextDesc');
    if (ey) ey.textContent = meta.eyebrow;
    const doc = state.doc;
    if (ti) ti.textContent = (tab === 'read' && doc) ? '读得专注，改得从容。' : meta.title;
    if (de) de.textContent = (tab === 'read' && doc) ? '以当前文档为中心 · 阅读、选字、OCR 与导出都在这里' : meta.desc;
    if (de && tab === 'suite' && window.MohSuite && typeof window.MohSuite.renderTopTabs === 'function') window.MohSuite.renderTopTabs();
    const dt = q('#dtDocTitle'), dm = q('#dtDocMeta'), led = q('.dt-doc-led');
    const extState = window.MohExt && window.MohExt._state;
    const activeBook = (tab === 'ebooks' && extState && extState.book) ? extState.book : null;
    if (dt) dt.textContent = activeBook ? activeBook.title : (doc ? (tab === 'editorial' ? '编辑审校 · ' + doc.title : doc.title) : (tab === 'read' ? '首页 · 本地文档工作台' : meta.title));
    if (dm) dm.textContent = activeBook ? (`第 ${(Number(extState.index) || 0) + 1} / ${(activeBook.chapters || []).length || 1} 章 · ${activeBook.format || '电子书'}`) : (tab === 'editorial' ? '253 条规则 · AI 智编' : (doc ? (doc.page_count + ' 页 · ' + (doc.dirty ? '有未保存修改' : '已保存 · v' + doc.current_version)) : (state.health ? (state.docs.length ? state.docs.length + ' 个本地会话' : '本地引擎在线') : '连接本地引擎中…')));
    if (led) { led.classList.toggle('dirty', !!(doc && doc.dirty && !activeBook)); led.classList.toggle('idle', !doc && !activeBook); }
    if (tab !== 'read' && document.body.classList.contains('focus-reading')) {
      document.body.classList.remove('focus-reading');
      const f = q('[data-shell-action="focus"]'); if (f) { f.classList.remove('is-active'); f.setAttribute('aria-pressed', 'false'); }
    }
    const vt = q('#versionTag'); if (vt && state.versionTag) vt.textContent = state.versionTag;
    document.title = activeBook ? (activeBook.title + ' — 墨衡 PDF') : (doc ? (doc.title + (doc.dirty ? ' • 有修改' : '') + ' — 墨衡 PDF') : '墨衡 PDF · 本地文档工作室');
    scheduleSessionSave();
  }

  /* ── 首页：把“打开文档”做成有温度的案卷台，同时保留全部既有操作入口 ── */
  window.renderWelcome = function renderWelcomeV5() {
    const recent = state.docs.slice(0, 6);
    const totalPages = state.docs.reduce((n, d) => n + (Number(d.page_count) || 0), 0);
    const cards = recent.map((d, i) => `
      <button class="home-doc" type="button" data-action="open-doc" data-id="${esc(d.id)}" title="继续处理 ${esc(d.title)}">
        <span class="home-doc-no">${String(i + 1).padStart(2, '0')}</span>
        <span class="home-doc-cover"><img loading="lazy" src="/api/docs/${d.id}/thumb/0?r=${encodeURIComponent(d._rev || d.updated_at)}" alt=""></span>
        <span class="home-doc-main">
          <b class="home-doc-name">${esc(d.title)}</b>
          <span class="home-doc-meta"><i class="${d.dirty ? 'is-dirty' : ''}"></i>${d.dirty ? '有未保存修改' : '已保存'} · ${d.page_count || '—'} 页 · v${d.current_version || d.version_count || 1}</span>
        </span>
        <span class="home-doc-arrow">${ico('arrowRight', 17)}</span>
      </button>`).join('');
    const shortcuts = [
      { tab: 'merge', no: '01', title: '合并组装', desc: '多份文件，自由挑页排顺序', icon: 'merge' },
      { tab: 'convert', no: '02', title: '格式转换', desc: 'PDF 与 Office、图片、CAD 互转', icon: 'export' },
      { tab: 'compare', no: '03', title: '版本对比', desc: '把差异清楚标在旧版副本上', icon: 'compare' },
      { tab: 'ebooks', no: '04', title: '电子书书房', desc: 'EPUB、MOBI、FB2 与漫画，本地阅读', icon: 'layers' },
      { tab: 'editorial', no: '05', title: '编辑审校与 AI 智编', desc: '253 条国标编校规则 · 本地 / 远程模型', icon: 'edit' }
    ].map(s => `
      <button class="home-flow" type="button" data-action="set-tab" data-tab="${s.tab}">
        <span class="home-flow-icon">${ico(s.icon, 20)}</span>
        <span class="home-flow-copy"><b>${s.title}</b><small>${s.desc}</small></span>
        <span class="home-flow-go">${ico('arrowRight', 16)}</span>
      </button>`).join('');

    q('#welcome').innerHTML = `
    <div class="home">
      <section class="home-hero">
        <div class="home-hero-copy">
          <div class="home-eyebrow"><span class="home-eyebrow-line"></span> MOHENG PDF <b>5.4</b> · 本地文档工作室</div>
          <h1>把文档，<br><em>放在案头。</em></h1>
          <p>一页纸，不必离开这台电脑。阅读、精修、识别、印装与归档，都在同一张安静的工作台上完成。</p>
          <div class="home-actions">
            <button class="home-btn home-btn-main" type="button" data-action="open-file">${ico('folder', 18)}<span>打开文档</span><kbd>Ctrl O</kbd></button>
            <button class="home-btn" type="button" data-action="new-blank">${ico('plus', 17)}<span>新建空白</span></button>
            <button class="home-btn" type="button" data-action="open-path">${ico('path', 17)}<span>本机路径</span></button>
            <button class="home-btn" type="button" data-shell-action="addresses">${ico('clock', 17)}<span>地址簿</span></button>
          </div>
          <div class="home-trust"><span>${ico('shield', 13)}原稿只读保护</span><span>数据不离开本机</span><span>版本留痕可回溯</span></div>
        </div>
        <div class="home-art" aria-hidden="true">
          <div class="art-halo"></div>
          <div class="art-sheet art-sheet-back"></div>
          <div class="art-sheet art-sheet-mid"></div>
          <div class="art-sheet art-sheet-main">
            <div class="art-top"><span>CASE FILE &nbsp;/&nbsp; 05</span><span class="art-dots"><i></i><i></i><i></i></span></div>
            <div class="art-title">墨衡</div>
            <div class="art-subtitle">本地文档工作台</div>
            <div class="art-rule"></div>
            <div class="art-chapter"><b>第一章</b><span>案头 · 阅读与留白</span></div>
            <div class="art-lines"><i style="width:96%"></i><i style="width:88%"></i><i style="width:93%"></i><i style="width:62%"></i></div>
            <div class="art-landscape">
              <svg viewBox="0 0 240 110" preserveAspectRatio="none">
                <defs><linearGradient id="artSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e0ece6"/><stop offset="1" stop-color="#f5f1e6"/></linearGradient></defs>
                <rect width="240" height="110" fill="url(#artSky)"/>
                <circle cx="184" cy="26" r="13" fill="#e3a57e" opacity=".85"/>
                <path d="M0 82 C28 66 46 77 68 54 S106 57 131 44 S175 69 204 42 S228 47 240 35 V110 H0Z" fill="#8fae9d" opacity=".68"/>
                <path d="M0 94 C35 80 64 94 91 72 S138 84 167 61 S212 82 240 65 V110 H0Z" fill="#466d60" opacity=".82"/>
                <path d="M0 102 C40 93 85 102 128 89 S190 99 240 86 V110 H0Z" fill="#263e38"/>
              </svg>
            </div>
            <div class="art-lines art-lines-foot"><i style="width:100%"></i><i style="width:86%"></i><i style="width:48%"></i></div>
            <div class="art-folio">— 12 —</div>
          </div>
          <div class="art-seal">衡</div>
          <div class="art-chip art-chip-a">${ico('shield', 14)}<span><b>本地优先</b><small>文件留在本机</small></span></div>
          <div class="art-chip art-chip-b">${ico('layers', 14)}<span><b>无损验真</b><small>每一页都经核对</small></span></div>
          <div class="art-caption">FIG. 01 &nbsp;·&nbsp; A QUIET PLACE FOR PAPERS</div>
        </div>
      </section>

      <section class="home-board">
        <div class="home-recent">
          <div class="home-section-head">
            <div><span class="home-kicker">RECENT DOSSIERS</span><h2>最近案卷</h2></div>
            <span class="home-count">${state.docs.length ? state.docs.length + ' 份会话 · 共 ' + totalPages + ' 页' : '尚无事卷'}</span>
          </div>
          <div class="home-docs">${cards || `
            <div class="home-empty">
              <span class="home-empty-icon">${ico('file', 23)}</span>
              <div><b>案头还是空的</b><p>打开一份 PDF，或把 Word、Excel、PPT、CAD、图片与文本直接拖到窗口。</p></div>
              <button class="btn primary sm" type="button" data-action="open-file">${ico('folder', 14)} 放入第一份文档</button>
            </div>`}</div>
        </div>
        <aside class="home-flows">
          <div class="home-section-head"><div><span class="home-kicker">WORKFLOWS</span><h2>工作流入口</h2></div></div>
          <div class="home-flow-list">${shortcuts}</div>
        </aside>
      </section>

      <section class="home-pillars">
        <div class="home-pillar"><span class="home-pillar-no">01</span><div><b>原稿只读，修改可撤销</b><small>每次加工都写入工作副本，历史版本独立留存。</small></div></div>
        <div class="home-pillar"><span class="home-pillar-no">02</span><div><b>从阅读到交付的完整链路</b><small>选字、OCR、页面编辑、无损压缩、转换与打印。</small></div></div>
        <div class="home-pillar"><span class="home-pillar-no">03</span><div><b>不依赖云端与账号</b><small>桌面窗口内置引擎，断网时也能处理你的文档。</small></div></div>
      </section>
    </div>`;
  };

  /* ── 命令面板 Ctrl+K ── */
  const docRequired = label => () => { if (!state.doc) toast('请先打开一份文档，再使用「' + label + '」', 'error'); };
  const COMMANDS = [
    { group: '文档', label: '打开文档…', hint: '选择 PDF、Office、CAD、图片或文本', icon: 'folder', keys: 'open file pdf 打开 文件', run: () => pickFiles('read') },
    { group: '文件', label: '文件中心（打开 / 打印 / 索引 / 动作向导 / 皮肤 / 偏好设置）…', hint: '整合文件菜单：文件浏览、批量打印、发票打印、打印模板、全文索引、动作向导、设置', icon: 'folder', keys: 'file menu 文件 中心 文件夹 浏览 偏好 设置 皮肤 print index', run: () => switchTab('file') },
    { group: '文件', label: '批量打印…', hint: '多文件排队、范围、份数、双面与方向', icon: 'print', keys: 'batch print 批量 打印', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('batch'), 60); } },
    { group: '文件', label: '批量处理中心（压缩 / 版本 / PDF-A / OCR）…', hint: '多个 PDF 一次排队处理，逐项报告，独立输出', icon: 'layers', keys: 'batch compress pdfa ocr 批量 压缩 版本 归档 识别 批处理', run: () => window.MohBatch6 && MohBatch6.open() },
    { group: '文件', label: '打印设置（打印机 / 打印机属性 / 双面 / 方向）…', hint: '选择默认打印机并保存打印偏好', icon: 'print', keys: 'printer print settings 打印机 设置 双面 方向', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('print'), 60); } },
    { group: '文件', label: '发票打印…', hint: '添加发票 PDF 并抽取金额、日期、买卖方，汇总导出', icon: 'file', keys: 'invoice 发票 打印 金额', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('invoice'), 60); } },
    { group: '文件', label: '全文索引（多 PDF 检索）…', hint: '为多个 PDF 建立本地全文索引并跨文档搜索', icon: 'scan', keys: 'index fulltext search 索引 全文 搜索', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('index'), 60); } },
    { group: '文件', label: '动作向导（分发 / Web 优化 / 脱敏 / 归档）…', hint: '一键批量处理当前文档并另存副本', icon: 'spark', keys: 'action wizard 动作 向导 分发 脱敏 归档', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('actions'), 60); } },
    { group: '文件', label: '皮肤与偏好设置…', hint: '主题、强调色、默认缩放、打印偏好与关闭确认', icon: 'refresh', keys: 'skin theme preferences settings 皮肤 主题 偏好 设置', run: () => { switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('theme'), 60); } },
    { group: '文件', label: '扩展管理（安装 / 新建 / 启用扩展）…', hint: '管理本地扩展包：命令、按钮、界面与后端接口', icon: 'spark', keys: 'extension plugin ext 扩展 插件 安装 新建', run: () => (window.MohExtensions ? MohExtensions.openManager() : switchTab('suite')) },
    { group: '文档', label: '新建空白 PDF…', hint: '选择纸张大小，创建一份干净文档', icon: 'new', keys: 'new blank 新建 空白', run: () => openNewBlankModal() },
    { group: '文档', label: '从本机路径打开…', hint: '输入完整文件路径或文件夹', icon: 'path', keys: 'path local 路径 文件', run: () => openPathModal() },
    { group: '文档', label: '保存为新版本', hint: 'Ctrl+S · 写入当前工作副本的新版本', icon: 'save', keys: 'save version 保存 版本', needsDoc: true, run: () => saveQuick() },
    { group: '文档', label: '保存 / 另存为（版本与格式）…', hint: '保存新版本，或把任意历史版本另存为 PDF / Word / Excel / 图片等', icon: 'file', keys: 'save as milestone 另存 版本 格式', needsDoc: true, run: () => (window.MohSaveCenter ? MohSaveCenter.open() : openSaveAsModal()) },
    { group: '文档', label: '查看版本历史', hint: '恢复、分支与定位历史快照', icon: 'clock', keys: 'history restore 历史 恢复', needsDoc: true, run: () => openVersionsModal() },
    { group: '文档', label: '打印文档…', hint: 'Ctrl+P · 打印机、页范围与打印快照', icon: 'print', keys: 'print 打印', needsDoc: true, run: () => openPrintModal() },
    { group: '文档', label: 'OCR 识别扫描页', hint: '把识别结果写回当前工作副本', icon: 'scan', keys: 'ocr scan 识别 扫描', needsDoc: true, run: () => runOcr() },
    { group: '工作台', label: '回到阅读台', hint: '当前文档阅读与最近案卷', icon: 'home', keys: 'read home 阅读', run: () => switchTab('read') },
    { group: '工作台', label: '返回案卷首页', hint: '保留全部本地会话，回到首页与地址簿', icon: 'folder', keys: 'home dashboard 首页 案卷 地址簿', run: () => goHome() },
    { group: '工作台', label: '页面精修', hint: '旋转、复制、删除、重排与叠加文字', icon: 'pages', keys: 'pages edit rotate 页面 编辑 旋转', run: () => switchTab('pages') },
    { group: '工作台', label: 'CAD 编辑（DXF / DWG）', hint: '图层、实体、墙门窗柱、标注与 DWG 保存', icon: 'edit', keys: 'cad dxf dwg 编辑 图纸 图层 墙 门 窗 柱', run: () => switchTab('cad') },
    { group: '工作台', label: 'CAD / 建筑工具箱…', hint: '图层控制、修改、标注、轴网、房间、楼梯屋顶、场地与图块等 86+ 命令', icon: 'spark', keys: 'cad toolbox 工具箱 建筑 修改 圆角 偏移 轴网 楼梯 屋顶 房间 填充 图层', run: () => { switchTab('cad'); setTimeout(() => window.MohCAD && MohCAD.openToolbox(), 60); } },
    { group: '工作台', label: 'CAD 清单与设计说明…', hint: '一键出工程量清单 Excel、导入清单对比图纸差异、导出设计说明及表格 Word', icon: 'file', keys: 'cad boq excel 清单 工程量 对比 设计说明 word 表格 导入', run: () => { switchTab('cad'); setTimeout(() => window.MohCADOffice && MohCADOffice.open(), 80); } },
    { group: '工作台', label: 'CAD 批量出图 / 打印…', hint: '多份 DXF / DWG 批量输出 PDF 并合并打印总集', icon: 'print', keys: 'cad batch plot print 批量 出图 打印 图纸', run: () => { switchTab('cad'); setTimeout(() => window.MohCAD && MohCAD.openBatch(), 60); } },
    { group: '工作台', label: '合并组装台', hint: '多文档挑页并按顺序拼合', icon: 'merge', keys: 'merge combine 合并 组装', run: () => switchTab('merge') },
    { group: '工作台', label: '格式转换', hint: '导出 Word、Excel、图片、CAD 等格式', icon: 'export', keys: 'convert export word excel png 转换 导出', run: () => switchTab('convert') },
    { group: '工作台', label: '文件对比', hint: '新旧版本差异标注与报告', icon: 'compare', keys: 'compare diff 对比 差异', run: () => switchTab('compare') },
    { group: '工作台', label: '编辑审校与规则库', hint: '253 条 tpl 国标编校规则 + 5 条文档体例检查', icon: 'scan', keys: 'editorial review proofread 编辑 审校 校对 规则 字词 标点', run: () => { switchTab('editorial'); if (window.MohEditorial) MohEditorial.setMode('review'); } },
    { group: '工作台', label: 'AI 智编（本地模型 / 远程 API）', hint: '润色、摘要、审读、扩写、续写与标题建议', icon: 'spark', keys: 'ai model local remote api 模型 智编 润色 摘要 本地 远程', run: () => { switchTab('editorial'); setTimeout(() => window.MohEditorial && MohEditorial.setMode('ai'), 40); } },
    { group: '工作台', label: '电子书书房', hint: 'EPUB、MOBI、FB2、CBZ 本地书架', icon: 'layers', keys: 'ebooks epub mobi library 电子书 书库', run: () => switchTab('ebooks') },
    { group: '工作台', label: '引擎与性能工具', hint: '资源调度、缓存、全文搜索与无损压缩', icon: 'refresh', keys: 'tools engine performance 工具 引擎 性能', run: () => switchTab('tools') },
    { group: '页面设置', label: '页面设置（页码 / 页眉页脚 / 水印 / 背景 / 页面大小 / 裁剪）…', hint: '添加或格式化页码、页眉页脚、水印、背景，调整页面大小、裁剪页面', icon: 'text', keys: 'page setup numbers watermark header footer background size crop 页面设置 页码 页眉 页脚 水印 背景 大小 裁剪 格式化', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.open('numbers') },
    { group: '页面设置', label: '逆页序编排 / 双面文件单面扫描穿插成稿（交叉合并）…', hint: '逆页序；两半穿插或多堆轮转穿插还原自然页序', icon: 'move', keys: 'reverse interleave scan 逆序 穿插 交叉 合并 扫描 成稿', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.open('order') },
    { group: '页面设置', label: '插入文件（PDF / OFD / Office / 图片…）', hint: '在当前文档中插入其它文件的所有页面', icon: 'upload', keys: 'insert ofd 插入 文件 图片 pdf', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.open('insert') },
    { group: '编辑', label: '打字（字体族 / 字号 / 颜色 / 粗细 / 方向）…', hint: '在页面上单击落点，选择字体、字号、颜色、粗细、下划线、方向后键入文字', icon: 'text', keys: 'type text 打字 输入 文字 字体 字号', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.toggleTyping() },
    { group: '编辑', label: '标亮（高亮 / 下划线 / 删除线）…', hint: '在页面上拖拽框选区域并标亮', icon: 'wand', keys: 'highlight 标亮 高亮 下划线', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.toggleHighlight() },
    { group: '编辑', label: '编辑对象（图片 / 矢量图形 / 文本块）…', hint: '点选页面上的对象：删除、移动、复制或替换为图片', icon: 'layers', keys: 'object 对象 图片 图形 移动 复制 删除', needsDoc: true, run: () => window.MohPageSetup && MohPageSetup.toggleObjectMode() },
    { group: '视图', label: (document.body.classList.contains('focus-reading') ? '退出沉浸阅读' : '进入沉浸阅读'), hint: 'Ctrl+Shift+F · 只留纸张与必要控制', icon: 'fit', keys: 'focus immersive zen 专注 沉浸 阅读', run: () => setFocus(!document.body.classList.contains('focus-reading')) },
    { group: '视图', label: (document.body.classList.contains('panels-collapsed') ? '展开侧栏' : '折叠侧栏'), hint: 'Ctrl+Shift+B · 给页面留出更多空间', icon: 'layers', keys: 'panels sidebar width 折叠 侧栏 宽度', run: () => togglePanels() }
  ];
  window.MohCommandRegistry = COMMANDS;

  let commandOpen = false, filteredCommands = [], cmdIndex = 0;
  function ensurePalette() {
    if (q('#cmdOverlay')) return;
    q('#shellOverlayRoot').insertAdjacentHTML('beforeend', `
      <div id="cmdOverlay" class="cmd-overlay" hidden>
        <div class="cmd-backdrop" data-cmd-dismiss="1"></div>
        <section class="cmd-panel" role="dialog" aria-modal="true" aria-label="墨衡命令面板">
          <div class="cmd-search-row">
            <span class="cmd-search-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg></span>
            <input id="cmdInput" type="text" autocomplete="off" spellcheck="false" placeholder="搜索命令，例如「打开」「OCR」「沉浸阅读」…" aria-label="搜索命令">
            <kbd class="cmd-esc">ESC</kbd>
          </div>
          <div id="cmdList" class="cmd-list" role="listbox"></div>
          <div class="cmd-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span class="cmd-foot-brand">墨衡命令台 <i>5.4</i></span></div>
        </section>
      </div>`);
    const overlay = q('#cmdOverlay'), input = q('#cmdInput');
    overlay.addEventListener('click', e => {
      if (e.target.closest('[data-cmd-dismiss]')) { closeCommand(); return; }
      const item = e.target.closest('[data-cmd-index]');
      if (item) runCommand(Number(item.dataset.cmdIndex));
    });
    overlay.addEventListener('mousedown', e => e.stopPropagation());
    input.addEventListener('input', () => { cmdIndex = 0; renderCommands(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (filteredCommands.length) { cmdIndex = (cmdIndex + 1) % filteredCommands.length; paintCommandSelection(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (filteredCommands.length) { cmdIndex = (cmdIndex - 1 + filteredCommands.length) % filteredCommands.length; paintCommandSelection(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (filteredCommands[cmdIndex]) runCommand(cmdIndex); }
    });
  }
  function renderCommands() {
    const input = q('#cmdInput'), list = q('#cmdList');
    if (!input || !list) return;
    const raw = input.value.trim().toLowerCase();
    const terms = raw ? raw.split(/\s+/) : [];
    filteredCommands = COMMANDS.filter(c => { const hay = (c.label + ' ' + c.hint + ' ' + c.keys + ' ' + c.group).toLowerCase(); return terms.every(t => hay.includes(t)); });
    if (!filteredCommands.length) { list.innerHTML = '<div class="cmd-empty"><b>没有找到匹配的命令</b><span>试试「打开」「转换」「页面」「OCR」或「侧栏」。</span></div>'; return; }
    cmdIndex = Math.min(cmdIndex, filteredCommands.length - 1);
    let group = '', html = '';
    filteredCommands.forEach((c, i) => {
      if (c.group !== group) { group = c.group; html += `<div class="cmd-group">${esc(group)}</div>`; }
      const disabled = c.needsDoc && !state.doc;
      html += `<button type="button" class="cmd-item ${i === cmdIndex ? 'active' : ''} ${disabled ? 'is-disabled' : ''}" data-cmd-index="${i}" role="option" aria-selected="${i === cmdIndex}">
        <span class="cmd-item-ico">${ico(c.icon, 18)}</span>
        <span class="cmd-item-copy"><b>${esc(c.label)}</b><small>${esc(disabled ? '打开文档后可用' : c.hint)}</small></span>
        ${disabled ? '<span class="cmd-need">需要文档</span>' : `<span class="cmd-enter">${ico('arrowRight', 15)}</span>`}
      </button>`;
    });
    list.innerHTML = html;
    const active = list.querySelector('.cmd-item.active'); if (active) active.scrollIntoView({ block: 'nearest' });
  }
  function paintCommandSelection() {
    const list = q('#cmdList'); if (!list) return;
    list.querySelectorAll('.cmd-item').forEach((el, i) => { const on = i === cmdIndex; el.classList.toggle('active', on); el.setAttribute('aria-selected', on ? 'true' : 'false'); });
    const active = list.querySelector('.cmd-item.active'); if (active) active.scrollIntoView({ block: 'nearest' });
  }
  function openCommand() {
    ensurePalette(); commandOpen = true;
    const overlay = q('#cmdOverlay'), input = q('#cmdInput');
    overlay.hidden = false; cmdIndex = 0; input.value = ''; renderCommands();
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }
  function closeCommand() {
    if (!commandOpen) return;
    commandOpen = false; const overlay = q('#cmdOverlay'); if (overlay) overlay.hidden = true;
  }
  function runCommand(i) {
    const cmd = filteredCommands[i]; if (!cmd) return;
    if (cmd.needsDoc && !state.doc) { toast('请先打开一份文档，再使用「' + cmd.label.replace(/…$/, '') + '」', 'error'); return; }
    closeCommand();
    setTimeout(() => { try { const r = cmd.run(); if (r && r.catch) r.catch(fail); } catch (err) { fail(err); } }, 25);
  }

  /* ── 记住地址：上次文档/电子书、页码/章节与真实文件地址 ── */
  let sessionRestoring = true, sessionTimer = null, lastSessionKey = '';
  function collectSession() {
    if (!state.health) return null;
    const ext = window.MohExt && window.MohExt._state;
    const at = new Date().toISOString();
    if (state.tab === 'ebooks' && ext && ext.book) {
      return { version: 1, restore: true, kind: 'ebook', ebookId: ext.book.id, chapter: Number(ext.index) || 0, title: ext.book.title || '', tab: 'ebooks', at: at };
    }
    if (state.doc) {
      return { version: 1, restore: true, kind: 'doc', docId: state.doc.id, page: Number(state.page) || 0, title: state.doc.title || '', path: state.doc.original_path || '', tab: state.tab === 'ebooks' ? 'read' : state.tab, at: at };
    }
    return { version: 1, restore: false, kind: 'home', tab: state.tab || 'read', at: at };
  }
  function sessionKey(s) { return s ? [s.restore, s.kind, s.docId || s.ebookId || '', s.page || s.chapter || 0, s.tab || ''].join('|') : ''; }
  function scheduleSessionSave() {
    if (sessionRestoring || !state.health) return;
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => { saveSessionNow(); }, 480);
  }
  async function saveSessionNow() {
    if (sessionRestoring || !state.health) return;
    const s = collectSession(); if (!s) return;
    const key = sessionKey(s); if (key === lastSessionKey) return;
    lastSessionKey = key;
    try { await api('/api/reading-state/desktop%3Alast-session', { method: 'POST', body: s }); } catch (_) {}
  }
  async function restoreSession() {
    try {
      const last = await api('/api/reading-state/desktop%3Alast-session');
      const saved = last && last.state;
      if (saved && saved.restore && saved.kind === 'ebook' && saved.ebookId && window.MohExt) {
        switchTab('ebooks');
        for (let i = 0; i < 24 && !Array.isArray(MohExt._state.books); i++) await new Promise(r => setTimeout(r, 80));
        if ((MohExt._state.books || []).some(b => b.id === saved.ebookId)) {
          await MohExt.openBook(saved.ebookId);
          toast('已回到上次阅读：' + (MohExt._state.book && MohExt._state.book.title || saved.title || '电子书'), 'ok', 2600);
        } else { switchTab('read'); }
      } else if (saved && saved.restore && saved.kind === 'doc' && saved.docId && state.docs.some(d => d.id === saved.docId)) {
        const info = await api('/api/docs/' + saved.docId);
        putDoc(info); state.tab = 'read';
        ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => { const v = q('#view-' + t); if (v) v.classList.toggle('active', t === 'read'); });
        adoptDoc(info, { page: Math.max(0, Number(saved.page) || 0) });
        const target = ['read','pages','cad','convert','compare','editorial','tools'].includes(saved.tab) ? saved.tab : 'read';
        switchTab(target);
        toast('已回到上次位置：' + (saved.title || info.title) + (saved.page ? ' · 第 ' + (Number(saved.page) + 1) + ' 页' : ''), 'ok', 2600);
      }
    } catch (err) { console.warn('restoreSession', err); }
    finally {
      sessionRestoring = false;
      lastSessionKey = sessionKey(collectSession());
      scheduleSessionSave();
    }
  }
  function goHome() {
    closeCommand();
    document.body.classList.remove('focus-reading');
    const fb = q('[data-shell-action="focus"]'); if (fb) { fb.classList.remove('is-active'); fb.setAttribute('aria-pressed', 'false'); }
    state.posMode = false; state.textPos = null; state.selected.clear(); state.docId = null; state.doc = null; state.layout = null; state.layoutKey = null; state.tab = 'read';
    ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => { const v = q('#view-' + t); if (v) v.classList.toggle('active', t === 'read'); });
    renderAll();
    toast('已回到案卷首页；本地会话、地址与阅读位置仍保留', 'ok', 2600);
  }
  async function openAddressBook() {
    let data;
    try { data = await api('/api/recent-locations'); } catch (err) { fail(err); return; }
    const locs = data.locations || [];
    const rows = locs.map(x => `<div class="addr-row ${x.kind}">
      <span class="addr-kind">${x.kind === 'ebook' ? esc(x.label || '电子书') : 'PDF'}</span>
      <div class="addr-main"><b title="${escAttr(x.title)}">${esc(x.title || '未命名')}</b><code title="${escAttr(x.path)}">${esc(x.path || '本地副本（暂无可用地址）')}</code><small>${esc(x.detail || '')} · ${esc(x.note || (x.kind === 'ebook' ? '本地书库' : '文档会话'))} · ${esc(fmtTime(x.updated_at) || '')}</small></div>
      <div class="addr-acts"><button type="button" class="btn xs primary" data-addr-open="${x.kind}:${esc(x.id)}">打开</button>${x.path && x.exists ? `<button type="button" class="btn xs" data-addr-reveal="${escAttr(x.path)}">定位</button>` : ''}</div>
    </div>`).join('');
    showModal(`${modalHead('ADDRESS BOOK', '地址簿', '记住上次阅读的页码、章节与最近文档的本机地址；PDF、MOBI 等拖入后都会记录在这里。')}
      <div class="modal-body"><div class="addr-book">${rows || '<div class="ed-empty"><b>地址簿还是空的</b><small>打开 PDF 或把文件拖进窗口后，地址会自动记在本机。</small></div>'}</div></div>
      <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">关闭</button></div>`, 'wide');
  }

  /* ── 交互绑定 ── */
  document.addEventListener('click', async e => {
    const shellBtn = e.target.closest('[data-shell-action]');
    if (shellBtn) {
      const act = shellBtn.dataset.shellAction;
      if (act === 'focus') setFocus(!document.body.classList.contains('focus-reading'));
      else if (act === 'panels') togglePanels();
      else if (act === 'addresses') openAddressBook();
      else postWindow(act);
      return;
    }
    const addrOpen = e.target.closest('[data-addr-open]');
    if (addrOpen) {
      const value = addrOpen.dataset.addrOpen || ''; const idx = value.indexOf(':'); const kind = value.slice(0, idx), id = value.slice(idx + 1);
      closeModal();
      try { if (kind === 'ebook' && window.MohExt) { switchTab('ebooks'); await MohExt.openBook(id); } else { switchTab('read'); await openDocById(id); } } catch (err) { fail(err); }
      return;
    }
    const addrReveal = e.target.closest('[data-addr-reveal]');
    if (addrReveal) { await revealPath(addrReveal.dataset.addrReveal || ''); return; }
    if (e.target.closest('#dtCommand')) openCommand();
  });
  const titlebar = q('#shellTitlebar');
  if (titlebar) {
    titlebar.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.target.closest('button,input,.dt-cmd,.dt-tool,.dt-window-buttons')) return;
      postWindow('drag');
    });
    titlebar.addEventListener('dblclick', e => {
      if (e.target.closest('button,input,.dt-cmd,.dt-tool,.dt-window-buttons')) return;
      postWindow('maximize');
    });
  }
  window.addEventListener('keydown', e => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); if (commandOpen) closeCommand(); else openCommand(); return; }
    if (commandOpen && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCommand(); return; }
    if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); setFocus(!document.body.classList.contains('focus-reading')); return; }
    if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); e.stopPropagation(); togglePanels(); return; }
  }, true);

  if (nativeHost) {
    // Native frameless resize: JS sees the pointer near the WebView edge and
    // hands the gesture to the Win32 sizing loop, so it stays smooth even
    // though the browser surface fills the whole client area.
    document.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.defaultPrevented || document.body.classList.contains('is-maximized')) return;
      const d = 6, x = e.clientX, y = e.clientY, w = window.innerWidth, h = window.innerHeight;
      let edge = '';
      if (x <= d && y <= d) edge = 'topleft';
      else if (x >= w - d && y <= d) edge = 'topright';
      else if (x <= d && y >= h - d) edge = 'bottomleft';
      else if (x >= w - d && y >= h - d) edge = 'bottomright';
      else if (x <= d) edge = 'left';
      else if (x >= w - d) edge = 'right';
      else if (y <= d) edge = 'top';
      else if (y >= h - d) edge = 'bottom';
      if (edge) { e.preventDefault(); e.stopPropagation(); postWindow('resize', { edge: edge }); }
    }, true);
    window.chrome.webview.addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'state') {
        document.body.classList.toggle('is-maximized', !!m.maximized);
        const btn = q('[data-shell-action="maximize"]'); if (btn) btn.title = m.maximized ? '还原' : '最大化';
      } else if (m.type === 'openPaths' && Array.isArray(m.paths) && m.paths.length) {
        window.MohShell.openPaths(m.paths);
      } else if (m.type === 'escape') { closeCommand(); }
    });
    postWindow('ready');
  }

  const baseRenderAll = window.renderAll;
  window.renderAll = function renderAllV5() {
    // The home view hides the empty side panels; set the document class before
    // the base renderer measures the page scroller so fit-to-width is exact.
    document.body.classList.toggle('has-doc', !!state.doc);
    const r = baseRenderAll.apply(this, arguments);
    syncChrome();
    return r;
  };

  window.MohShell = {
    native: nativeHost,
    sync: syncChrome,
    openCommand: openCommand,
    closeCommand: closeCommand,
    setFocus: setFocus,
    togglePanels: togglePanels,
    restoreSession: restoreSession,
    goHome: goHome,
    openAddressBook: openAddressBook,
    saveSessionNow: saveSessionNow,
    async openPaths(paths) {
      const list = (paths || []).filter(Boolean); if (!list.length) return;
      try {
        for (let i = 0; i < list.length; i++) {
          const res = await withBusy('正在打开 ' + list[i].split(/[\\/]/).pop() + '…', () => api('/api/docs/open', { method: 'POST', body: { path: list[i] } }));
          const docs = res.documents || [res.document];
          docs.forEach(putDoc); state.tab = 'read';
          ['suite','file','read','pages','cad','merge','convert','compare','editorial','ebooks','tools'].forEach(t => { const v = q('#view-' + t); if (v) v.classList.toggle('active', t === 'read'); });
          document.body.classList.remove('focus-reading');
          adoptDoc(docs[0]); toast('已打开 ' + docs.length + ' 个文件，当前：' + docs[0].title);
        }
      } catch (err) { fail(err); }
    }
  };
  ensurePalette();
  syncChrome();
  setInterval(() => { if (!sessionRestoring) scheduleSessionSave(); }, 1500);
})();
