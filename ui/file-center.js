/* 墨衡 PDF 5.6 · 文件中心整合
 * 文件菜单（打开 / 创建 / 属性 / 保存 / 另存为 / 打印设置 / 批量打印 / 高级打印 / 发票打印 / 打印模板 /
 * 共享 / 恢复 / 本地备份 / 导出 / 关闭 / PDF 优化 / 索引 / 动作向导 / 皮肤 / 偏好设置 / 文件文件夹）
 * + 阅读台侧栏面板（页面 / 书签 / 注释 / 附件 / 工具箱）
 */
(() => {
  'use strict';
  const $w = s => document.querySelector(s);
  const $$w = s => Array.from(document.querySelectorAll(s));
  const escA = s => esc(String(s ?? ''));

  const NAV = [
    ['open', '打开', 'folder'], ['create', '创建', 'new'], ['props', '属性', 'file'],
    ['save', '保存', 'save'], ['saveas', '另存为', 'export'], ['print', '打印 / 打印机设置', 'print'],
    ['batch', '批量打印', 'print'], ['advprint', '高级打印', 'print'], ['invoice', '发票打印', 'file'],
    ['templates', '打印模板', 'text'], ['share', '共享', 'path'], ['recover', '恢复', 'undo'],
    ['backup', '本地备份', 'shield'], ['export', '导出', 'export'], ['close', '关闭', 'close'],
    ['optimize', 'PDF 优化', 'layers'], ['index', '索引', 'scan'], ['actions', '动作向导', 'spark'],
    ['theme', '皮肤', 'refresh'], ['prefs', '偏好设置', 'engine'], ['browse', '文件文件夹', 'folder']
    , ['ext', '扩展', 'spark']
  ];
  const THEMES = [
    { id: 'light', label: '浅色', desc: '默认松烟纸色', sw: ['#f6f3ec', '#fffdf8', '#c8563b'] },
    { id: 'sepia', label: '护眼', desc: '暖黄纸底，长时间阅读', sw: ['#efe3cc', '#fff6e3', '#b4532a'] },
    { id: 'dark', label: '深色', desc: '深墨背景，夜间使用', sw: ['#131a22', '#1d2631', '#f08a6c'] },
    { id: 'contrast', label: '高对比', desc: '黑底白字高对比', sw: ['#000000', '#111111', '#ffd400'] }
  ];
  const ACCENTS = ['#c8563b', '#ef4444', '#f59e0b', '#10b981', '#0ea5e9', '#6366f1', '#a855f7', '#64748b'];
  const DEFAULT_SETTINGS = {
    theme: 'light', accent: '#c8563b', defaultZoom: 'fit', restoreSession: true, confirmClose: true, showDirtyDot: true,
    autoSaveInterval: 0,
    print: { printer: '', copies: 1, duplex: 'simplex', paper: 'auto', orientation: 'auto', color_mode: 'color', content: 'document', scale_mode: 'fit', auto_rotate: true, auto_center: true },
    index: { autoIndexOnOpen: false }, customActions: []
  };
  const fc = {
    section: 'open', settings: null, printers: null, busy: false,
    browsePath: '', browseData: null,
    templates: null, actions: null,
    batchFiles: [], batchResult: null,
    invoiceFiles: [], invoiceRows: null, invoiceTotal: 0,
    indexStatus: null, indexHits: null, indexQuery: '',
    prefsCat: 'general', prefsDraft: null,
    message: '', lastOutput: ''
  };

  // ───────────────────────────── 设置与外观 ─────────────────────────────
  function fallbackSettings() { return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)); }
  async function loadSettings(force = false) {
    if (fc.settings && !force) return fc.settings;
    try { const r = await api('/api/settings'); fc.settings = Object.assign(fallbackSettings(), r.settings || {}); }
    catch (_) { fc.settings = fallbackSettings(); }
    fc.settings.print = Object.assign({}, DEFAULT_SETTINGS.print, fc.settings.print || {});
    return fc.settings;
  }
  async function saveSettings(patch) {
    try {
      const r = await api('/api/settings', { method: 'POST', body: patch });
      fc.settings = Object.assign(fallbackSettings(), r.settings || {});
      applyAppearance(fc.settings);
      return fc.settings;
    } catch (err) { fail(err); return null; }
  }
  function applyAppearance(s) {
    const theme = (s && s.theme) || 'light';
    document.body.dataset.theme = theme;
    const acc = s && /^#[0-9a-fA-F]{6}$/.test(s.accent || '') ? s.accent : '#c8563b';
    document.documentElement.style.setProperty('--accent', acc);
    document.documentElement.style.setProperty('--accent-soft', acc + '22');
    try { localStorage.setItem('mohpdf.theme', theme); localStorage.setItem('mohpdf.accent', acc); } catch (_) {}
  }
  async function loadPrinters(force = false) {
    if (fc.printers && !force) return fc.printers;
    try { const r = await api('/api/printers'); fc.printers = r.printers || []; } catch (_) { fc.printers = []; }
    return fc.printers;
  }
  const printerOptions = (sel) => `<option value="">（仅生成打印快照，不送打印机）</option>` + (fc.printers || []).map(p => `<option value="${escA(p.name)}"${p.name === sel ? ' selected' : ''}>${escA(p.name)}${p.default ? ' · 默认' : ''} · ${escA(p.status || '')}</option>`).join('');
  function docLine(d) { return d ? `<b>${escA(d.title)}</b> · ${d.page_count} 页 · v${d.current_version}${d.dirty ? ' · 有未保存修改' : ' · 已保存'}` : '未打开文档'; }
  function curDoc() { return state.doc || null; }
  function needDoc() { if (!curDoc()) { toast('请先打开文档', 'error'); return false; } return true; }
  async function openDocPath(path) {
    const res = await withBusy('正在打开 ' + String(path).split(/[\\/]/).pop() + '…', () => api('/api/docs/open', { method: 'POST', body: { path } }));
    const docs = res.documents || [res.document]; docs.forEach(putDoc);
    switchTab('read');
    acceptInfo(res.document);
    toast('已打开 ' + res.document.title);
    const s = fc.settings;
    if (s && s.index && s.index.autoIndexOnOpen && res.document && res.document.id) {
      api('/api/index/build', { method: 'POST', body: { doc_ids: [res.document.id] } }).catch(() => {});
    }
    return res.document;
  }
  async function refreshDocInfo(id) {
    try { const info = await api('/api/docs/' + id); putDoc(info); if (state.doc && state.doc.id === id) { state.doc = info; renderAll(); } return info; } catch (_) { return null; }
  }

  // ───────────────────────────── 渲染框架 ─────────────────────────────
  function renderFileRibbon() {
    const rib = $w('#ribbon');
    if (!rib) return;
    rib.innerHTML = `<div class="rib-group"><button class="rib-btn primary" data-fc-nav="open">${ico('folder')}<span>打开</span></button><button class="rib-btn" data-fc-nav="browse">${ico('path')}<span>文件文件夹</span></button><button class="rib-btn" data-fc-nav="create">${ico('new')}<span>创建</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-fc-nav="save">${ico('save')}<span>保存</span></button><button class="rib-btn" data-fc-nav="saveas">${ico('file')}<span>另存为</span></button><button class="rib-btn" data-fc-nav="print">${ico('print')}<span>打印设置</span></button><button class="rib-btn" data-fc-nav="batch">${ico('print')}<span>批量打印</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-fc-nav="invoice">${ico('file')}<span>发票打印</span></button><button class="rib-btn" data-fc-nav="templates">${ico('text')}<span>打印模板</span></button><button class="rib-btn" data-fc-nav="index">${ico('scan')}<span>全文索引</span></button><button class="rib-btn" data-fc-nav="actions">${ico('spark')}<span>动作向导</span></button></div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-fc-nav="theme">${ico('refresh')}<span>皮肤</span></button><button class="rib-btn teal" data-fc-nav="prefs">${ico('engine')}<span>偏好设置</span></button><button class="rib-btn" data-fc-nav="ext">${ico('spark')}<span>扩展</span></button></div><div class="rib-spacer"></div><div class="ribbon-note">${ico('shield',15)}&nbsp;文件中心 · 本地设置与打印快照只保存在本机</div>`;
  }
  async function render() {
    const view = $w('#view-file'); if (!view) return;
    await loadSettings();
    applyAppearance(fc.settings);
    await loadPrinters();
    renderFileRibbon();
    view.innerHTML = `<div class="fc-wrap"><aside class="fc-nav" aria-label="文件菜单">${NAV.map(([id, label, icon]) => `<button type="button" class="fc-nav-btn ${fc.section === id ? 'active' : ''}" data-fc-nav="${id}">${ico(icon, 16)}<span>${label}</span></button>`).join('')}</aside><div class="fc-main" id="fcMain"><div class="fc-loading">正在加载…</div></div></div>`;
    await paintSection();
  }
  async function paintSection() {
    const main = $w('#fcMain'); if (!main) return;
    const section = fc.section;
    fc._paintSeq = (fc._paintSeq || 0) + 1;
    const seq = fc._paintSeq;
    $$w('.fc-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.fcNav === fc.section));
    try {
      const html = await (SECTIONS[section] || SECTIONS.open)();
      if (seq !== fc._paintSeq || fc.section !== section || !$w('#fcMain')) return;
      main.innerHTML = html;
      if (BIND[section]) BIND[section]();
    } catch (err) { if (seq === fc._paintSeq) main.innerHTML = `<div class="fc-error">${ico('info', 16)} ${escA(err.message || err)}</div>`; }
  }
  async function goto(section) {
    fc.section = section || 'open';
    if (state.tab !== 'file') { switchTab('file'); return; }
    await paintSection();
    const nav = $w('#view-file .fc-nav-btn.active'); if (nav && nav.scrollIntoView) nav.scrollIntoView({ block: 'nearest' });
  }

  // ───────────────────────────── 各分区渲染 ─────────────────────────────
  const SECTIONS = {};
  const BIND = {};

  // 打开
  SECTIONS.open = async () => {
    const docs = state.docs || [];
    const cards = docs.map(d => `<div class="fc-doc-card"><div class="fc-doc-cover">${d.page_count ? `<img loading="lazy" src="/api/docs/${d.id}/thumb/0?r=${encodeURIComponent(d._rev || d.updated_at)}" alt="">` : ico('file', 24)}</div><div class="fc-doc-info"><b title="${escA(d.title)}">${escA(d.title)}</b><small>${d.page_count || 0} 页 · ${d.dirty ? '有未保存修改' : '已保存'} · v${d.current_version || 1}</small><span class="fc-doc-path" title="${escA(d.original_path || '')}">${escA(d.original_path || '')}</span></div><div class="fc-doc-acts"><button type="button" class="btn sm primary" data-action="open-doc" data-id="${d.id}">打开</button><button type="button" class="btn sm" data-fc-reveal="${escA(d.original_path || d.working || '')}">定位</button></div></div>`).join('');
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">FILE CENTER</span><h1>打开</h1><p>打开文档、浏览本机文件夹，或继续处理最近的文档。</p></div><div class="fc-head-acts"><button type="button" class="btn primary" data-action="open-file">${ico('folder', 15)} 打开文件</button><button type="button" class="btn" data-fc-nav="browse">${ico('path', 15)} 浏览文件夹</button><button type="button" class="btn" data-fc-nav="create">${ico('new', 15)} 新建空白 PDF</button></div></div>
      <div class="fc-grid-cards"><button type="button" class="fc-quick" data-action="open-file"><span class="fc-quick-ico">${ico('folder', 22)}</span><b>打开文件</b><small>PDF / OFD / Office / CAD / 图片 / 文本 / 电子书</small></button><button type="button" class="fc-quick" data-fc-nav="browse"><span class="fc-quick-ico">${ico('path', 22)}</span><b>文件文件夹</b><small>浏览桌面、文档、下载与任意本机目录</small></button><button type="button" class="fc-quick" data-fc-nav="print"><span class="fc-quick-ico">${ico('print', 22)}</span><b>打印与打印机设置</b><small>单文档打印、双面、方向、纸张与默认打印机</small></button><button type="button" class="fc-quick" data-fc-nav="batch"><span class="fc-quick-ico">${ico('layers', 22)}</span><b>批量打印</b><small>多文件排队，逐项范围与份数</small></button></div>
      <h2 class="fc-h2">最近文档 <span class="fc-count">${docs.length}</span></h2>
      <div class="fc-doc-list">${cards || `<div class="fc-empty">还没有文档会话。点击「打开文件」或把文件拖进窗口。</div>`}</div></div>`;
  };

  // 创建
  SECTIONS.create = async () => `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">CREATE</span><h1>创建</h1><p>创建空白 PDF，或从其它格式导入后转为 PDF。</p></div></div>
    <div class="fc-panel fc-form"><h2 class="fc-h2">新建空白 PDF</h2>
    <div class="fc-row"><div class="field"><label for="fcNewTitle">文档名称</label><input id="fcNewTitle" class="input" value="未命名文档" maxlength="80"></div><div class="field"><label for="fcNewSize">页面尺寸</label><select id="fcNewSize" class="input"><option value="A4">A4（210 × 297 mm）</option><option value="A3">A3（297 × 420 mm）</option><option value="LETTER">Letter（216 × 279 mm）</option><option value="LANDSCAPE">横向 A4</option></select></div><div class="field fc-field-end"><button type="button" class="btn primary" id="fcCreateBtn">${ico('plus', 15)} 创建空白 PDF</button></div></div>
    <div class="fc-note">${ico('info', 14)} 创建后会打开阅读台，可继续使用「打字」「页面设置」「插入文件」等功能。需要把图片、Word、Excel、PPT、CAD 转成 PDF，请使用「打开文件」，它们会自动转换为 PDF 会话。</div></div>
    <div class="fc-panel"><h2 class="fc-h2">从其它格式创建</h2><div class="fc-actions"><button type="button" class="btn" data-action="open-file">${ico('folder', 15)} 打开 Office / 图片 / CAD 转为 PDF</button><button type="button" class="btn" data-fc-nav="browse">${ico('path', 15)} 浏览本机文件夹</button></div></div></div>`;
  BIND.create = () => {
    $w('#fcCreateBtn')?.addEventListener('click', async () => {
      const title = (val('#fcNewTitle') || '未命名文档').trim(), size = val('#fcNewSize') || 'A4';
      try {
        const res = await withBusy('正在创建空白 PDF…', () => api('/api/docs/new', { method: 'POST', body: { title, size } }));
        putDoc(res.document); switchTab('read'); acceptInfo(res.document); toast('已创建空白 PDF：' + res.document.title);
      } catch (err) { fail(err); }
    });
  };

  // 属性
  SECTIONS.props = async () => {
    const d = curDoc();
    if (!d) return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PROPERTIES</span><h1>属性</h1><p>打开文档后可查看与编辑文档属性。</p></div></div><div class="fc-empty">${ico('file', 26)}<br>当前没有打开的文档。<button class="btn primary" data-fc-nav="open">去打开文档</button></div></div>`;
    let ins = null; try { ins = await api(`/api/docs/${d.id}/tools/inspect`); } catch (_) {}
    const m = (ins && ins.metadata) || {};
    const f = (k, label, val) => `<div class="field"><label for="fcMeta_${k}">${label}</label><input id="fcMeta_${k}" class="input" value="${escA(val || '')}"></div>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PROPERTIES</span><h1>属性</h1><p>${escA(d.title)} · ${d.page_count} 页 · ${ins ? fmtBytes(ins.size_bytes) : ''} · ${ins ? ins.format : ''}</p></div></div>
    <div class="fc-panel"><h2 class="fc-h2">文档属性（写入当前工作副本）</h2><div class="fc-form"><div class="fc-row2">${f('title', '标题', m.title)}${f('author', '作者', m.author)}${f('subject', '主题', m.subject)}${f('keywords', '关键词', m.keywords)}${f('creator', '创建程序', m.creator)}${f('producer', 'PDF 生成器', m.producer)}</div><div class="fc-actions"><button type="button" class="btn primary" id="fcMetaSave">${ico('save', 15)} 保存属性</button></div></div></div>
    <div class="fc-panel"><h2 class="fc-h2">文档信息</h2><div class="fc-kv"><span>页数</span><b>${d.page_count}</b><span>当前版本</span><b>v${d.current_version}（共 ${(d.versions || []).length} 个版本）</b><span>状态</span><b>${d.dirty ? '有未保存修改' : '已保存'}</b><span>原件路径</span><b class="fc-mono">${escA(d.original_path || '—')}</b><span>工作副本</span><b class="fc-mono">${escA(d.working || '—')}</b><span>图片 / 链接 / 书签</span><b>${ins ? `${ins.images} / ${ins.links} / ${ins.bookmarks}` : '—'}</b></div></div></div>`;
  };
  BIND.props = () => {
    $w('#fcMetaSave')?.addEventListener('click', async () => {
      const d = curDoc(); if (!d) return;
      const fields = {}; ['title', 'author', 'subject', 'keywords', 'creator', 'producer'].forEach(k => { const el = $w('#fcMeta_' + k); if (el) fields[k] = el.value; });
      try {
        const res = await withBusy('正在写入文档属性…', () => api(`/api/docs/${d.id}/tools/metadata`, { method: 'POST', body: { fields } }));
        toast('文档属性已写入当前工作副本');
        const info = await refreshDocInfo(d.id); await paintSection();
      } catch (err) { fail(err); }
    });
  };

  // 保存 / 另存为
  SECTIONS.save = async () => {
    const d = curDoc();
    if (!d) return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SAVE</span><h1>保存</h1></div></div><div class="fc-empty">${ico('file', 26)}<br>当前没有打开的文档。<button class="btn primary" data-fc-nav="open">去打开文档</button></div></div>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SAVE</span><h1>保存</h1><p>${docLine(d)}</p></div></div><div class="fc-panel fc-form"><h2 class="fc-h2">保存为新版本</h2><div class="fc-row"><div class="field" style="flex:1"><label for="fcSaveLabel">版本说明</label><input id="fcSaveLabel" class="input" maxlength="80" value="${escA(d.last_action || '手动保存')}"></div><div class="field fc-field-end"><button type="button" class="btn primary" id="fcSaveBtn">${ico('save', 15)} 保存新版本</button></div></div><div class="fc-note">${ico('info', 14)} 保存会把当前工作副本写入版本历史，原稿与已有版本保持不动；也可以同时另存一份 PDF：<button type="button" class="btn sm" data-fc-nav="saveas">另存为…</button></div></div></div>`;
  };
  BIND.save = () => {
    $w('#fcSaveBtn')?.addEventListener('click', async () => {
      const d = curDoc(); if (!d) return; const label = (val('#fcSaveLabel') || '手动保存').trim();
      try {
        await withBusy('正在保存当前文档的新版本…', () => api(`/api/docs/${d.id}/save`, { method: 'POST', body: { label, force_new: true } }));
        const info = await refreshDocInfo(d.id); toast(`已保存为新版本 v${info ? info.current_version : ''}`); paintSection();
      } catch (err) { fail(err); }
    });
  };
  SECTIONS.saveas = async () => {
    const d = curDoc();
    if (!d) return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SAVE AS</span><h1>另存为</h1></div></div><div class="fc-empty">${ico('file', 26)}<br>当前没有打开的文档。<button class="btn primary" data-fc-nav="open">去打开文档</button></div></div>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SAVE AS</span><h1>另存为</h1><p>选择不同历史版本或当前工作副本，另存为 PDF、OFD、Word、Excel、图片等格式；不改动原稿与已有版本。</p></div></div><div class="fc-panel"><h2 class="fc-h2">当前文档</h2><p>${docLine(d)}</p><div class="fc-actions"><button type="button" class="btn primary" id="fcSaveAsOpen">${ico('file', 15)} 打开「保存 / 另存为中心」…</button><button type="button" class="btn" data-fc-nav="backup">${ico('shield', 15)} 本地备份</button></div></div></div>`;
  };
  BIND.saveas = () => { $w('#fcSaveAsOpen')?.addEventListener('click', () => { if (window.MohSaveCenter) MohSaveCenter.open(); }); };

  // 打印 / 打印机设置
  function printFormHtml(prefix) {
    const p = (fc.settings && fc.settings.print) || DEFAULT_SETTINGS.print;
    return `<div class="fc-form">
      <div class="fc-row"><div class="field" style="flex:1.4"><label for="${prefix}Printer">打印机</label><select id="${prefix}Printer" class="input">${printerOptions(p.printer)}</select></div><div class="field fc-field-end"><button type="button" class="btn" id="${prefix}Refresh">${ico('refresh', 14)} 刷新打印机</button></div><div class="field"><label for="${prefix}Copies">份数</label><input id="${prefix}Copies" class="input" type="number" min="1" max="99" value="${Number(p.copies) || 1}"></div><div class="field"><label for="${prefix}Pages">打印范围 <small>留空=全部</small></label><input id="${prefix}Pages" class="input" value="all" placeholder="all 或 1-3,5"></div></div>
      <div class="fc-row"><div class="field"><label for="${prefix}Duplex">双面打印</label><select id="${prefix}Duplex" class="input"><option value="simplex"${p.duplex === 'simplex' ? ' selected' : ''}>单面打印</option><option value="long-edge"${p.duplex === 'long-edge' ? ' selected' : ''}>双面打印 · 长边翻转</option><option value="short-edge"${p.duplex === 'short-edge' ? ' selected' : ''}>双面打印 · 短边翻转</option></select></div><div class="field"><label for="${prefix}Orient">方向</label><select id="${prefix}Orient" class="input"><option value="auto"${p.orientation === 'auto' ? ' selected' : ''}>自动 · 横向/纵向</option><option value="portrait"${p.orientation === 'portrait' ? ' selected' : ''}>纵向</option><option value="landscape"${p.orientation === 'landscape' ? ' selected' : ''}>横向</option></select></div><div class="field"><label for="${prefix}Paper">纸张</label><select id="${prefix}Paper" class="input"><option value="auto"${p.paper === 'auto' ? ' selected' : ''}>自动</option><option value="A4"${p.paper === 'A4' ? ' selected' : ''}>A4</option><option value="A3"${p.paper === 'A3' ? ' selected' : ''}>A3</option><option value="A5"${p.paper === 'A5' ? ' selected' : ''}>A5</option><option value="B5"${p.paper === 'B5' ? ' selected' : ''}>B5</option><option value="LETTER"${p.paper === 'LETTER' ? ' selected' : ''}>Letter</option></select></div><div class="field"><label for="${prefix}Color">颜色</label><select id="${prefix}Color" class="input"><option value="color"${p.color_mode === 'color' ? ' selected' : ''}>彩色</option><option value="mono"${p.color_mode === 'mono' ? ' selected' : ''}>黑白 / 灰度</option></select></div></div>
      <div class="fc-row"><div class="field"><label for="${prefix}Content">打印内容</label><select id="${prefix}Content" class="input"><option value="document"${p.content === 'document' ? ' selected' : ''}>文档和标注</option><option value="document-only"${p.content === 'document-only' ? ' selected' : ''}>仅文档</option></select></div><div class="field"><label for="${prefix}Scale">缩放</label><select id="${prefix}Scale" class="input"><option value="fit"${p.scale_mode === 'fit' ? ' selected' : ''}>适合打印边距</option><option value="shrink"${p.scale_mode === 'shrink' ? ' selected' : ''}>缩小至可打印区域</option><option value="none"${p.scale_mode === 'none' ? ' selected' : ''}>无缩放</option></select></div><div class="field fc-checks"><label><input type="checkbox" id="${prefix}AutoRotate"${p.auto_rotate !== false ? ' checked' : ''}> 自动旋转</label><label><input type="checkbox" id="${prefix}AutoCenter"${p.auto_center !== false ? ' checked' : ''}> 自动居中</label><label><input type="checkbox" id="${prefix}Dry" checked> 仅生成打印快照</label></div></div>
    </div>`;
  }
  function collectPrint(prefix) {
    const p = (fc.settings && fc.settings.print) || DEFAULT_SETTINGS.print;
    return {
      printer: val('#' + prefix + 'Printer') || '', copies: Math.max(1, Math.min(99, Number(val('#' + prefix + 'Copies')) || 1)),
      duplex: val('#' + prefix + 'Duplex') || p.duplex, orientation: val('#' + prefix + 'Orient') || p.orientation,
      paper: val('#' + prefix + 'Paper') || p.paper, color_mode: val('#' + prefix + 'Color') || p.color_mode,
      content: val('#' + prefix + 'Content') || p.content, scale_mode: val('#' + prefix + 'Scale') || p.scale_mode,
      auto_rotate: !!($w('#' + prefix + 'AutoRotate') && $w('#' + prefix + 'AutoRotate').checked),
      auto_center: !!($w('#' + prefix + 'AutoCenter') && $w('#' + prefix + 'AutoCenter').checked),
      pages: (val('#' + prefix + 'Pages') || 'all').trim() || 'all', dry: !!($w('#' + prefix + 'Dry') && $w('#' + prefix + 'Dry').checked),
    };
  }
  async function bindPrintForm(prefix) {
    $w('#' + prefix + 'Refresh')?.addEventListener('click', async () => { await loadPrinters(true); await paintSection(); toast(fc.printers && fc.printers.length ? `检测到 ${fc.printers.length} 台打印机` : '系统没有报告可用打印机'); });
    $w('#' + prefix + 'Save')?.addEventListener('click', async () => {
      const c = collectPrint(prefix);
      await saveSettings({ print: { printer: c.printer, copies: c.copies, duplex: c.duplex, orientation: c.orientation, paper: c.paper, color_mode: c.color_mode, content: c.content, scale_mode: c.scale_mode, auto_rotate: c.auto_rotate, auto_center: c.auto_center } });
      toast('打印设置已保存为默认'); paintSection();
    });
    $w('#' + prefix + 'Run')?.addEventListener('click', async () => {
      const d = curDoc(); if (!d) { toast('请先打开文档', 'error'); return; }
      const c = collectPrint(prefix);
      if (!c.dry && !c.printer) { toast('请选择打印机，或勾选「仅生成打印快照」', 'error'); return; }
      try {
        const res = await withBusy(c.dry ? '正在生成打印快照…' : '正在提交打印快照到系统打印队列…', () => api('/api/print', { method: 'POST', body: { id: d.id, printer: c.dry ? null : c.printer, copies: c.copies, pages: c.pages === 'all' ? null : c.pages, dry_run: c.dry, options: { duplex: c.duplex, paper: c.paper, orientation: c.orientation, color_mode: c.color_mode, content: c.content, scale_mode: c.scale_mode, auto_rotate: c.auto_rotate, auto_center: c.auto_center } } }));
        fc.lastOutput = res.prepared || ''; fc.message = res.message || '打印快照已生成'; toast(fc.message); paintSection();
      } catch (err) { fail(err); }
    });
  }
  SECTIONS.print = async () => {
    const d = curDoc(); const p = fc.settings.print;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PRINT & PRINTER SETTINGS</span><h1>打印 · 打印机设置</h1><p>选择默认打印机并设置份数、双面、方向、纸张、颜色与缩放；设置会保存在本机偏好中。${d ? '' : '（当前没有打开文档，仍可先保存打印机设置）'}</p></div></div>
    <div class="fc-panel">${printFormHtml('fcP')}<div class="fc-actions"><button type="button" class="btn" id="fcPSave">${ico('save', 15)} 保存为默认打印设置</button><button type="button" class="btn primary" id="fcPRun" ${d ? '' : 'disabled'}>${ico('print', 15)} 生成打印快照 / 打印</button><span class="fc-spacer"></span><span class="fc-muted">当前文档：${escA(d ? d.title : '未打开')}</span></div></div>
    ${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">在资源管理器中定位</button></div>` : ''}
    <div class="fc-panel fc-note">${ico('info', 14)} 说明：系统打印机队列由 Windows 打印处理器接管，Python 传入的「双面 / 纸张 / 方向」等偏好会记录在打印任务与本机设置中；打印快照按页码范围与份数排好页序。实际双面/纸张进纸方式以打印机驱动与纸张设置为准。</div></div>`;
  };
  BIND.print = () => bindPrintForm('fcP');
  SECTIONS.advprint = async () => {
    const d = curDoc();
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">ADVANCED PRINT</span><h1>高级打印</h1><p>更完整的打印偏好：双面翻转方式、方向、纸张、颜色、打印内容、缩放、自动旋转与自动居中。</p></div></div><div class="fc-panel">${printFormHtml('fcA')}<div class="fc-actions"><button type="button" class="btn" id="fcASave">${ico('save', 15)} 保存为默认打印设置</button><button type="button" class="btn primary" id="fcARun" ${d ? '' : 'disabled'}>${ico('print', 15)} 打印当前文档快照</button><button type="button" class="btn" data-fc-nav="batch">${ico('layers', 15)} 去批量打印</button></div></div>
    ${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button></div>` : ''}</div>`;
  };
  BIND.advprint = () => bindPrintForm('fcA');

  // 批量打印
  SECTIONS.batch = async () => {
    const d = curDoc(); const p = fc.settings.print;
    const docs = (state.docs || []).map(x => `<label class="fc-check-row"><input type="checkbox" data-fc-bbatch-doc="${x.id}" value="${x.id}"> <span>${escA(x.title)} <small>· ${x.page_count || 0} 页</small></span></label>`).join('') || '<span class="fc-muted">没有打开的文档</span>';
    const rows = fc.batchFiles.map((it, i) => `<tr><td>${i + 1}</td><td>${escA(it.title)}</td><td><input class="input fc-sm-input" data-fc-batch-pages="${i}" value="${escA(it.pages || 'all')}" placeholder="all 或 1-3,5"></td><td><input class="input fc-sm-input" type="number" min="1" max="99" data-fc-batch-copies="${i}" value="${Number(it.copies) || 1}"></td><td><button type="button" class="btn sm" data-fc-batch-remove="${i}">移除</button></td></tr>`).join('') || `<tr><td colspan="5" class="fc-muted" style="text-align:center;padding:18px">还没有要打印的文件：从下方选择已打开的文档，或点「添加本地文件」。</td></tr>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">BATCH PRINT</span><h1>批量打印</h1><p>把多个文件排入一个打印队列，逐项设置范围与份数；每个文件可单独成功或失败，互不影响。</p></div></div>
    <div class="fc-panel"><div class="fc-row"><div class="field" style="flex:1.4"><label for="fcBPrinter">打印机</label><select id="fcBPrinter" class="input">${printerOptions(p.printer)}</select></div><div class="field"><label for="fcBDuplex">双面打印</label><select id="fcBDuplex" class="input"><option value="simplex">单面打印</option><option value="long-edge"${p.duplex === 'long-edge' ? ' selected' : ''}>长边翻转</option><option value="short-edge"${p.duplex === 'short-edge' ? ' selected' : ''}>短边翻转</option></select></div><div class="field"><label for="fcBOrient">方向</label><select id="fcBOrient" class="input"><option value="auto">自动</option><option value="portrait">纵向</option><option value="landscape">横向</option></select></div><div class="field fc-field-end"><label class="fc-inline-check"><input type="checkbox" id="fcBDry" checked> 仅生成打印快照（不实际送打印机）</label></div></div>
    <table class="fc-table"><thead><tr><th style="width:46px">编号</th><th>名称</th><th style="width:150px">范围</th><th style="width:90px">份数</th><th style="width:80px">操作</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="fc-actions"><button type="button" class="btn primary" id="fcBatchRun" ${fc.batchFiles.length ? '' : 'disabled'}>${ico('print', 15)} 开始批量打印（${fc.batchFiles.length} 个文件）</button><button type="button" class="btn" id="fcBatchClear" ${fc.batchFiles.length ? '' : 'disabled'}>清空列表</button><label class="btn fc-file-btn">${ico('upload', 15)} 添加本地文件<input type="file" id="fcBatchFileInput" multiple accept=".pdf,.ofd,.docx,.doc,.xlsx,.xls,.pptx,.png,.jpg,.jpeg,.tif,.tiff,.txt"></label></div></div>
    <div class="fc-panel"><h2 class="fc-h2">从已打开的文档添加</h2><div class="fc-check-list">${docs}</div><div class="fc-actions"><button type="button" class="btn" id="fcBatchAddDocs">${ico('plus', 15)} 添加勾选的文档</button></div></div>
    ${fc.batchResult ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.batchResult.message || '')}</b>${fc.batchResult.combined ? `<div class="fc-mono">合并快照：${escA(fc.batchResult.combined)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.batchResult.combined)}">定位合并快照</button>` : ''}${(fc.batchResult.items || []).map((it, i) => `<div class="fc-list-item ${it.ok ? '' : 'fc-bad'}">${i + 1}. ${escA(it.title || '')} ${it.ok ? `· ${it.logical_pages} 页（${it.pages} 页 × ${it.copies} 份）` : `· ${escA(it.error || '失败')}`} ${it.ok && it.snapshot ? `<button type="button" class="link-btn" data-fc-reveal="${escA(it.snapshot)}">定位</button>` : ''}</div>`).join('')}</div>` : ''}</div>`;
  };
  BIND.batch = () => {
    $w('#fcBatchAddDocs')?.addEventListener('click', () => {
      $$w('[data-fc-bbatch-doc]').forEach(cb => { if (!cb.checked) return; const d = docById(cb.value) || (state.docs || []).find(x => x.id === cb.value); if (!d) return; if (!fc.batchFiles.some(it => it.doc_id === d.id)) fc.batchFiles.push({ doc_id: d.id, title: d.title, pages: 'all', copies: 1 }); cb.checked = false; });
      paintSection();
    });
    $w('#fcBatchFileInput')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []); e.target.value = ''; if (!files.length) return;
      try {
        for (const f of files) { const up = await api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f }); fc.batchFiles.push({ path: up.path, title: f.name, pages: 'all', copies: 1 }); }
        toast(`已添加 ${files.length} 个文件到批量打印列表`); paintSection();
      } catch (err) { fail(err); }
    });
    $w('#fcBatchClear')?.addEventListener('click', () => { fc.batchFiles = []; fc.batchResult = null; paintSection(); });
    $w('#fcBatchRun')?.addEventListener('click', async () => {
      if (!fc.batchFiles.length) return;
      const items = fc.batchFiles.map(it => ({ doc_id: it.doc_id || undefined, path: it.path || undefined, pages: it.pages || 'all', copies: Math.max(1, Math.min(99, Number(it.copies) || 1)) }));
      const options = { printer: val('#fcBPrinter') || '', duplex: val('#fcBDuplex') || 'simplex', orientation: val('#fcBOrient') || 'auto', dry_run: !!($w('#fcBDry') && $w('#fcBDry').checked) };
      if (!options.dry_run && !options.printer) { toast('请选择打印机，或勾选「仅生成打印快照」', 'error'); return; }
      try {
        fc.batchResult = await withBusy('正在生成批量打印任务…', () => api('/api/print/batch', { method: 'POST', body: { items, options } }));
        toast(fc.batchResult.message || '批量打印任务已完成'); paintSection();
      } catch (err) { fail(err); }
    });
  };

  // 发票打印
  SECTIONS.invoice = async () => {
    const rows = fc.invoiceRows || [];
    const body = rows.map((r, i) => `<tr><td>${i + 1}</td><td title="${escA(r.path || '')}">${escA(r.name || '')}</td><td>${escA(r.number || '—')}</td><td>${escA(r.date || '—')}</td><td>${escA(r.buyer || '—')}</td><td>${escA(r.seller || '—')}</td><td class="fc-num">${r.amount === null || r.amount === undefined ? '—' : Number(r.amount).toFixed(2)}</td><td>${escA(r.note || '')}</td></tr>`).join('') || `<tr><td colspan="8" class="fc-muted" style="text-align:center;padding:20px">还没有添加发票。点击「添加文件」选择一个或多个发票 PDF。</td></tr>`;
    const total = rows.reduce((s, r) => s + (typeof r.amount === 'number' ? r.amount : 0), 0);
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">INVOICE PRINT</span><h1>发票打印</h1><p>添加 PDF 发票，自动抽取发票号码、开票日期、购买方、销售方与价税合计金额并汇总；可导出 CSV 汇总表。</p></div></div>
    <div class="fc-panel"><div class="fc-actions"><label class="btn primary fc-file-btn">${ico('plus', 15)} 添加文件（发票 PDF）<input type="file" id="fcInvFileInput" multiple accept=".pdf"></label><button type="button" class="btn" id="fcInvRescan" ${fc.invoiceFiles.length ? '' : 'disabled'}>${ico('refresh', 15)} 重新识别</button><button type="button" class="btn" id="fcInvExport" ${rows.length ? '' : 'disabled'}>${ico('export', 15)} 导出汇总 CSV</button><button type="button" class="btn" id="fcInvClear" ${fc.invoiceFiles.length ? '' : 'disabled'}>清空</button></div>
    <table class="fc-table"><thead><tr><th style="width:42px">编号</th><th>名称</th><th>发票号码</th><th>开票日期</th><th>购买方</th><th>销售方</th><th style="width:100px">金额</th><th>备注</th></tr></thead><tbody>${body}</tbody><tfoot><tr><td colspan="6" style="text-align:right">合计金额</td><td class="fc-num"><b>¥ ${total.toFixed(2)}</b></td><td></td></tr></tfoot></table>
    <div class="fc-note">${ico('info', 14)} 已识别到 ${rows.filter(r => typeof r.amount === 'number').length}/${rows.length} 张发票的金额。电子发票文字层可直接识别；扫描件需先 OCR 生成文字层。识别结果为版式文本抽取，请以票面为准。</div></div>${fc.message ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b></div>` : ''}</div>`;
  };
  function bindInvoice() {
    $w('#fcInvFileInput')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []); e.target.value = ''; if (!files.length) return;
      try {
        for (const f of files) { const up = await withBusy('正在上传 ' + f.name + '…', () => api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f })); fc.invoiceFiles.push({ path: up.path, name: f.name }); }
        await rescanInvoice();
      } catch (err) { fail(err); }
    });
    $w('#fcInvRescan')?.addEventListener('click', () => rescanInvoice());
    $w('#fcInvClear')?.addEventListener('click', () => { fc.invoiceFiles = []; fc.invoiceRows = []; fc.message = ''; paintSection(); });
    $w('#fcInvExport')?.addEventListener('click', async () => {
      try { const r = await withBusy('正在导出 CSV 汇总…', () => api('/api/invoice/export', { method: 'POST', body: { rows: fc.invoiceRows || [] } })); fc.message = '已导出：' + r.output; toast('已导出发票汇总 CSV'); paintSection(); } catch (err) { fail(err); }
    });
  }
  async function rescanInvoice() {
    if (!fc.invoiceFiles.length) { fc.invoiceRows = []; paintSection(); return; }
    try { const r = await withBusy('正在识别发票字段…', () => api('/api/invoice/scan', { method: 'POST', body: { files: fc.invoiceFiles.map(f => ({ path: f.path })) } })); fc.invoiceRows = r.rows || []; fc.invoiceTotal = r.total || 0; fc.message = `已识别 ${r.count} 个文件，合计金额 ¥ ${Number(r.total || 0).toFixed(2)}`; paintSection(); }
    catch (err) { fail(err); }
  }
  BIND.invoice = bindInvoice;

  // 打印模板
  SECTIONS.templates = async () => {
    if (!fc.templates) { try { const r = await api('/api/print/templates'); fc.templates = r.templates || []; } catch (_) { fc.templates = []; } }
    const preview = id => { if (id === 'grid') return '<span class="fc-tpl-grid"></span>'; if (id === 'cornell') return '<span class="fc-tpl-cornell"><i></i><i></i><i></i></span>'; if (id === 'dots') return '<span class="fc-tpl-dots"></span>'; if (id === 'blank') return '<span class="fc-tpl-blank"></span>'; return '<span class="fc-tpl-lines"></span>'; };
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PRINT TEMPLATES</span><h1>打印模板</h1><p>选择模板生成可打印的 PDF 纸张（信笺、方格、康奈尔笔记、单行、点阵、空白），生成后会作为文档打开并自动保存在导出目录。</p></div><div class="fc-head-acts"><div class="field"><label for="fcTplSize">纸张尺寸</label><select id="fcTplSize" class="input"><option value="A4">A4</option><option value="A5">A5</option><option value="LETTER">Letter</option><option value="A3">A3</option></select></div></div></div>
    <div class="fc-tpl-grid-wrap">${(fc.templates || []).map(t => `<div class="fc-tpl-card"><div class="fc-tpl-preview">${preview(t.id)}</div><b>${escA(t.label)}</b><small>${escA(t.hint || '')}</small><button type="button" class="btn sm primary" data-fc-tpl="${t.id}">${ico('export', 13)} 生成模板 PDF</button></div>`).join('')}</div>
    ${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button></div>` : ''}</div>`;
  };
  BIND.templates = () => {
    $$w('[data-fc-tpl]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.fcTpl, size = val('#fcTplSize') || 'A4';
      try { const r = await withBusy('正在生成打印模板…', () => api('/api/print/templates/generate', { method: 'POST', body: { template: id, size } })); fc.lastOutput = r.output; fc.message = `已生成「${(fc.templates.find(t => t.id === id) || {}).label || id}」模板`; toast(fc.message); await openDocPath(r.output); }
      catch (err) { fail(err); }
    }));
  };

  // 共享
  SECTIONS.share = async () => {
    const d = curDoc();
    if (!d) return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SHARE</span><h1>共享</h1></div></div><div class="fc-empty">${ico('file', 26)}<br>当前没有打开的文档。<button class="btn primary" data-fc-nav="open">去打开文档</button></div></div>`;
    const path = d.original_path || d.working || '';
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">SHARE</span><h1>共享</h1><p>本程序不联网上传文档；可通过导出副本、复制路径或在资源管理器中定位来分享当前文档。</p></div></div>
    <div class="fc-panel"><h2 class="fc-h2">当前文档</h2><p>${docLine(d)}</p><div class="fc-kv"><span>文件路径</span><b class="fc-mono">${escA(path)}</b></div><div class="fc-actions"><button type="button" class="btn primary" id="fcShareExport">${ico('export', 15)} 导出 PDF 副本到导出目录</button><button type="button" class="btn" data-fc-copy="${escA(path)}">${ico('copy', 15)} 复制文件路径</button><button type="button" class="btn" data-fc-reveal="${escA(path)}">${ico('folder', 15)} 在资源管理器中定位</button><button type="button" class="btn" data-fc-nav="backup">${ico('shield', 15)} 本地备份</button></div></div>
    ${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button></div>` : ''}</div>`;
  };
  BIND.share = () => {
    $w('#fcShareExport')?.addEventListener('click', async () => {
      const d = curDoc(); if (!d) return;
      try { const res = await withBusy('正在导出 PDF 副本…', () => api(`/api/docs/${d.id}/export`, { method: 'POST', body: { format: 'pdf', version: 'latest' } })); fc.lastOutput = res.output || res.target || ''; fc.message = '已导出 PDF 副本'; toast(fc.message); paintSection(); } catch (err) { fail(err); }
    });
  };

  // 恢复 / 本地备份
  SECTIONS.recover = async () => {
    const d = curDoc();
    if (!d) return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">RECOVER</span><h1>恢复</h1></div></div><div class="fc-empty">${ico('file', 26)}<br>当前没有打开的文档。<button class="btn primary" data-fc-nav="open">去打开文档</button></div></div>`;
    const vs = (d.versions || []).slice().reverse();
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">RECOVER</span><h1>恢复</h1><p>原稿始终保持不动；可从任意历史版本恢复当前工作副本，也可撤销上一步操作。</p></div></div>
    <div class="fc-panel"><div class="fc-actions"><button type="button" class="btn" data-action="undo" ${d.can_undo ? '' : 'disabled'}>${ico('undo', 15)} 撤销上一步</button><span class="fc-muted">当前：${docLine(d)}</span></div></div>
    <div class="fc-panel"><h2 class="fc-h2">版本历史</h2><div class="fc-version-list">${vs.map(v => `<div class="fc-version-item"><span class="fc-ver-tag">v${String(v.number).padStart(3, '0')}</span><span class="fc-ver-name">${escA(v.label || '保存版本')}</span><span class="fc-muted">${fmtTime(v.created_at)} · ${fmtBytes(v.bytes || 0)}</span><button type="button" class="btn sm" data-action="restore-version" data-number="${v.number}">恢复此版本</button></div>`).join('')}</div></div></div>`;
  };
  async function backupCurrent(all) {
    const docs = all ? (state.docs || []) : (curDoc() ? [curDoc()] : []);
    if (!docs.length) { toast('没有可备份的文档', 'error'); return; }
    const root = (state.health && state.health.data_root) || '';
    if (!root) { toast('无法确定数据目录', 'error'); return; }
    let ok = 0; const outputs = [];
    for (const d of docs) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const stem = String(d.title || 'doc').replace(/\.[^.]+$/, '');
      const target = `${root}\\backups\\${stem}-backup-${stamp}.pdf`;
      try { const res = await withBusy(`正在备份 ${d.title}…`, () => api(`/api/docs/${d.id}/export`, { method: 'POST', body: { format: 'pdf', version: 'latest', target } })); outputs.push(res.output || target); ok++; } catch (err) { fail(err); }
    }
    if (ok) { fc.lastOutput = outputs[outputs.length - 1]; fc.message = `已完成 ${ok} 个文档的本地备份`; toast(fc.message); paintSection(); }
  }
  SECTIONS.backup = async () => {
    const d = curDoc();
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">LOCAL BACKUP</span><h1>本地备份</h1><p>把当前工作副本（含未保存修改）另存一份 PDF 到数据目录下的 backups 文件夹，不改变原稿、版本与当前工作副本。</p></div></div>
    <div class="fc-panel"><p>${d ? docLine(d) : '当前没有打开的文档，仍可备份所有已打开的文档。'}</p><div class="fc-actions"><button type="button" class="btn primary" id="fcBackupCur" ${d ? '' : 'disabled'}>${ico('shield', 15)} 备份当前文档</button><button type="button" class="btn" id="fcBackupAll" ${(state.docs || []).length ? '' : 'disabled'}>${ico('layers', 15)} 备份全部打开文档（${(state.docs || []).length}）</button><button type="button" class="btn" id="fcBackupOpenDir">${ico('folder', 15)} 打开备份文件夹</button></div></div>
    ${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位备份文件</button></div>` : ''}</div>`;
  };
  BIND.backup = () => {
    $w('#fcBackupCur')?.addEventListener('click', () => backupCurrent(false));
    $w('#fcBackupAll')?.addEventListener('click', () => backupCurrent(true));
    $w('#fcBackupOpenDir')?.addEventListener('click', async () => {
      const root = (state.health && state.health.data_root) || ''; if (!root) return;
      try { await api('/api/docs/new', { method: 'POST', body: { title: '__noop__' } }).catch(() => {}); } catch (_) {}
      const dir = `${root}\\backups`; try { await api('/api/reveal', { method: 'POST', body: { path: dir } }); } catch (err) { fail(err); }
    });
  };

  // 导出
  SECTIONS.export = async () => {
    const d = curDoc();
    const fmts = (state.formats || []);
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">EXPORT</span><h1>导出</h1><p>把当前（或所选历史版本）导出为 PDF、OFD、Word、Excel、PPT、图片、文本、CAD 等格式。</p></div></div>
    <div class="fc-panel"><p>${d ? docLine(d) : '当前没有打开的文档。'}</p><div class="fc-fmt-grid">${fmts.map(f => `<button type="button" class="fc-fmt ${f.id === 'pdf' ? 'primary' : ''}" data-fc-export="${escA(f.id)}" ${d ? '' : 'disabled'}><b>${escA(f.name || f.id)}</b><small>${escA(f.hint || '')}</small></button>`).join('')}</div><div class="fc-actions"><button type="button" class="btn primary" id="fcOpenSaveCenter">${ico('file', 15)} 打开保存 / 另存为中心（版本与格式）…</button><button type="button" class="btn" data-action="set-tab" data-tab="convert">${ico('export', 15)} 进入格式转换工作区</button></div></div>${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button></div>` : ''}</div>`;
  };
  BIND.export = () => {
    $w('#fcOpenSaveCenter')?.addEventListener('click', () => { if (window.MohSaveCenter) MohSaveCenter.open(); });
    $$w('[data-fc-export]').forEach(btn => btn.addEventListener('click', async () => {
      const d = curDoc(); if (!d) return; const fmt = btn.dataset.fcExport;
      try {
        const res = await withBusy(`正在导出为 ${fmt.toUpperCase()}…`, () => api(`/api/docs/${d.id}/export`, { method: 'POST', body: { format: fmt, version: 'latest' } }));
        fc.lastOutput = res.output || res.target || ''; fc.message = `已导出为 ${fmt.toUpperCase()}`; toast(fc.message); paintSection();
      } catch (err) { fail(err); }
    }));
  };

  // 关闭
  SECTIONS.close = async () => {
    const d = curDoc();
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">CLOSE</span><h1>关闭</h1><p>关闭文件只会归档当前文档会话并从文件栏移除；原稿与历史版本仍保留在本机，可随时重新打开。</p></div></div>
    <div class="fc-panel"><p>${d ? docLine(d) : '当前没有激活的文档。'}</p><div class="fc-actions"><button type="button" class="btn primary" id="fcCloseCur" ${d ? '' : 'disabled'}>${ico('close', 15)} 关闭当前文件</button><button type="button" class="btn" id="fcCloseOthers" ${(state.docs || []).length > 1 ? '' : 'disabled'}>关闭其它文件</button><button type="button" class="btn" id="fcCloseAll" ${(state.docs || []).length ? '' : 'disabled'}>关闭全部文件</button><button type="button" class="btn" id="fcGoHome">${ico('home', 15)} 返回案卷首页</button></div><div class="fc-note">${ico('info', 14)} 含未保存修改的文档会弹出「保存并关闭 / 直接关闭 / 取消」确认。</div></div></div>`;
  };
  BIND.close = () => {
    $w('#fcCloseCur')?.addEventListener('click', () => { const d = curDoc(); if (d && window.MohWorkspace54) MohWorkspace54.closeDocTab(d.id); });
    $w('#fcCloseOthers')?.addEventListener('click', async () => { const keep = curDoc() ? curDoc().id : ''; const ids = (state.docs || []).filter(d => d.id !== keep).map(d => d.id); for (const id of ids) { const info = docById(id); if (!info || info.dirty) continue; try { await api(`/api/docs/${id}/close`, { method: 'POST' }); state.docs = state.docs.filter(x => x.id !== id); } catch (_) {} } renderAll(); paintSection(); });
    $w('#fcCloseAll')?.addEventListener('click', async () => { const ids = (state.docs || []).map(d => d.id); for (const id of ids) { const info = docById(id); if (!info || info.dirty) continue; try { await api(`/api/docs/${id}/close`, { method: 'POST' }); state.docs = state.docs.filter(x => x.id !== id); } catch (_) {} } if (window.MohWorkspace54) { const ids2 = state.docs.map(x => x.id); for (const id of ids2) await MohWorkspace54.closeDocTab(id); } else renderAll(); paintSection(); });
    $w('#fcGoHome')?.addEventListener('click', async () => { if (window.MohShell && MohShell.goHome) await MohShell.goHome(); else switchTab('read'); });
  };

  // PDF 优化
  SECTIONS.optimize = async () => {
    const d = curDoc();
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PDF OPTIMIZE</span><h1>PDF 优化</h1><p>无损缩减体积、清理对象与压缩页面图像；原稿与已保存版本保持不动。</p></div></div>
    <div class="fc-panel"><p>${d ? docLine(d) : '当前没有打开的文档。'}</p><div class="fc-actions"><button type="button" class="btn primary" id="fcOptBest">${ico('spark', 15)} 对当前文档执行无损优化（另存优化副本）</button><button type="button" class="btn" data-action="set-tab" data-tab="tools">${ico('engine', 15)} 打开引擎 → 压缩工具（快速 / 无损 / 极限）</button></div><div class="fc-note">${ico('info', 14)} 这里执行 PyMuPDF 的清理压缩（garbage=4、deflate），生成副本保存在导出目录，不改变当前文档。</div></div>${fc.lastOutput ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message)}</b><div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button></div>` : ''}</div>`;
  };
  BIND.optimize = () => {
    $w('#fcOptBest')?.addEventListener('click', async () => {
      const d = curDoc(); if (!d) return;
      try { const res = await withBusy('正在对当前文档执行无损优化…', () => api('/api/actions/run', { method: 'POST', body: { action: 'prepare', doc_id: d.id } })); fc.lastOutput = res.output || ''; fc.message = res.message || '已生成优化副本'; toast(fc.message); paintSection(); } catch (err) { fail(err); }
    });
  };

  // 索引
  SECTIONS.index = async () => {
    let st = null; try { st = await api('/api/index/status'); fc.indexStatus = st; } catch (_) {}
    const docs = (state.docs || []).map(d => `<label class="fc-check-row"><input type="checkbox" data-fc-idx-doc="${d.id}" checked> <span>${escA(d.title)} <small>· ${d.page_count || 0} 页</small></span></label>`).join('') || '<span class="fc-muted">没有打开的文档可建立索引</span>';
    const indexed = (st && st.docs) || [];
    const hits = fc.indexHits || [];
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">FULL-TEXT INDEX</span><h1>索引 · 全文检索</h1><p>为多个 PDF 建立本地全文索引，之后可按关键词跨文档检索并直接跳到所在页面。</p></div><div class="fc-head-acts"><span class="fc-badge">已索引 ${st ? st.doc_count : 0} 个文档 · ${st ? st.page_count : 0} 页</span></div></div>
    <div class="fc-panel"><h2 class="fc-h2">编录全文索引</h2><div class="fc-check-list">${docs}</div><div class="fc-actions"><button type="button" class="btn primary" id="fcIdxBuild">${ico('scan', 15)} 为勾选文档建立 / 更新索引</button><button type="button" class="btn" id="fcIdxBuildAll">${ico('layers', 15)} 为全部打开文档建立索引</button></div><div class="fc-note">${ico('info', 14)} 全文索引保存在本机数据目录（SQLite），不会上传；重新建索引会替换该文档的旧索引。扫描件需先 OCR 出文字层才能被检索。</div></div>
    <div class="fc-panel"><h2 class="fc-h2">搜索</h2><div class="fc-row"><div class="field" style="flex:1"><input id="fcIdxQuery" class="input" placeholder="输入关键词，例如：合同 金额 第 12 页" value="${escA(fc.indexQuery)}"></div><div class="field fc-field-end"><button type="button" class="btn primary" id="fcIdxSearch">${ico('scan', 15)} 搜索</button></div></div>${hits.length ? `<div class="fc-hit-list">${hits.map(h => `<button type="button" class="fc-hit" data-fc-idx-open="${h.doc_id}" data-page="${h.page}"><b>${escA(h.title)} · 第 ${h.page + 1} 页</b><small>${escA(h.snippet)}</small></button>`).join('')}</div>` : (fc.indexHits ? `<div class="fc-empty">没有找到匹配结果。</div>` : '')}</div>
    <div class="fc-panel"><h2 class="fc-h2">管理嵌入索引 <span class="fc-count">${indexed.length}</span></h2>${indexed.length ? indexed.map(d => `<div class="fc-list-item"><b>${escA(d.title)}</b><span class="fc-muted">${d.pages} 页 · ${escA(d.updated_at || '')}</span><span class="fc-spacer"></span><button type="button" class="btn sm" data-fc-idx-remove="${escA(d.doc_id)}">移除索引</button></div>`).join('') : '<div class="fc-muted">索引为空。</div>'}</div></div>`;
  };
  BIND.index = () => {
    const build = async (all) => {
      const ids = all ? null : $$w('[data-fc-idx-doc]').filter(c => c.checked).map(c => c.dataset.fcIdxDoc);
      if (!all && !ids.length) { toast('请先勾选要建立索引的文档', 'error'); return; }
      try { const r = await withBusy('正在建立全文索引…', () => api('/api/index/build', { method: 'POST', body: { doc_ids: ids } })); toast(r.message || '索引完成'); await paintSection(); } catch (err) { fail(err); }
    };
    $w('#fcIdxBuild')?.addEventListener('click', () => build(false));
    $w('#fcIdxBuildAll')?.addEventListener('click', () => build(true));
    $w('#fcIdxSearch')?.addEventListener('click', async () => { fc.indexQuery = ($w('#fcIdxQuery')?.value || '').trim(); if (!fc.indexQuery) { toast('请输入搜索关键字', 'error'); return; } try { const r = await withBusy('正在检索全文索引…', () => api('/api/index/search', { method: 'POST', body: { query: fc.indexQuery } })); fc.indexHits = r.hits || []; await paintSection(); } catch (err) { fail(err); } });
    $w('#fcIdxQuery')?.addEventListener('keydown', e => { if (e.key === 'Enter') $w('#fcIdxSearch')?.click(); });
    $$w('[data-fc-idx-remove]').forEach(b => b.addEventListener('click', async () => { try { await api('/api/index/remove', { method: 'POST', body: { doc_id: b.dataset.fcIdxRemove } }); toast('已移除该文档的索引'); paintSection(); } catch (err) { fail(err); } }));
  };

  // 动作向导
  SECTIONS.actions = async () => {
    if (!fc.actions) { try { fc.actions = await api('/api/actions'); } catch (_) { fc.actions = { actions: [], customActions: [] }; } }
    const d = curDoc();
    const acts = fc.actions.actions || [];
    const custom = fc.actions.customActions || [];
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">ACTION WIZARD</span><h1>动作向导</h1><p>对当前文档一键执行常见整理动作并另存副本（不覆盖原稿）；也可以把多个步骤组合成自定义动作。</p></div></div>
    <div class="fc-panel fc-note">${ico('info', 14)} 当前文档：${d ? docLine(d) : '<b>未打开文档</b> —— 请先打开一个 PDF，再执行动作。'}</div>
    <div class="fc-grid-cards">${acts.map(a => `<div class="fc-action-card"><div><b>${escA(a.label)}</b><small>${escA(a.hint || '')}</small></div><button type="button" class="btn sm primary" data-fc-action="${a.id}" ${d ? '' : 'disabled'}>执行</button></div>`).join('')}</div>
    <div class="fc-panel"><h2 class="fc-h2">自定义动作</h2>${custom.length ? custom.map((c, i) => `<div class="fc-list-item"><b>${escA(c.name || c.id)}</b><span class="fc-muted">${escA((c.steps || []).map(s => (acts.find(a => a.id === s) || {}).label || s).join(' → '))}</span><span class="fc-spacer"></span><button type="button" class="btn sm primary" data-fc-custom-run="${escA(c.id)}" ${d ? '' : 'disabled'}>执行</button><button type="button" class="btn sm" data-fc-custom-del="${i}">删除</button></div>`).join('') : '<div class="fc-muted" style="margin-bottom:8px">还没有自定义动作。</div>'}
    <div class="fc-row"><div class="field"><label for="fcCustomName">自定义动作名称</label><input id="fcCustomName" class="input" placeholder="例如：对外分发前处理"></div></div><div class="fc-check-list">${acts.map(a => `<label class="fc-check-row"><input type="checkbox" data-fc-custom-step="${a.id}"> <span>${escA(a.label)}</span></label>`).join('')}</div><div class="fc-actions"><button type="button" class="btn" id="fcCustomAdd">${ico('plus', 15)} 保存为自定义动作</button></div></div>
    ${fc.lastOutput || fc.message ? `<div class="fc-panel fc-result"><b>${ico('check', 15)} ${escA(fc.message || '')}</b>${fc.lastOutput ? `<div class="fc-mono">${escA(fc.lastOutput)}</div><button type="button" class="btn sm" data-fc-reveal="${escA(fc.lastOutput)}">定位</button>` : ''}</div>` : ''}</div>`;
  };
  async function runAction(action) {
    const d = curDoc(); if (!needDoc()) return;
    try { const res = await withBusy('正在执行动作向导…', () => api('/api/actions/run', { method: 'POST', body: { action, doc_id: d.id } })); fc.message = res.message || '动作已完成'; fc.lastOutput = res.output || (res.outputs && res.outputs.length ? (res.outputs[res.outputs.length - 1].output || '') : '') || ''; toast(fc.message); if (res.document) { putDoc(res.document); state.doc = res.document; renderAll(); } await paintSection(); } catch (err) { fail(err); }
  }
  BIND.actions = () => {
    $$w('[data-fc-action]').forEach(b => b.addEventListener('click', () => runAction(b.dataset.fcAction)));
    $$w('[data-fc-custom-run]').forEach(b => b.addEventListener('click', () => runAction('custom:' + b.dataset.fcCustomRun)));
    $$w('[data-fc-custom-del]').forEach(b => b.addEventListener('click', async () => { const list = (fc.actions.customActions || []).slice(); list.splice(Number(b.dataset.fcCustomDel), 1); fc.actions.customActions = list; await saveSettings({ customActions: list }); paintSection(); }));
    $w('#fcCustomAdd')?.addEventListener('click', async () => {
      const name = (val('#fcCustomName') || '').trim(); const steps = $$w('[data-fc-custom-step]').filter(c => c.checked).map(c => c.dataset.fcCustomStep);
      if (!name) { toast('请输入自定义动作名称', 'error'); return; } if (!steps.length) { toast('请至少勾选一个步骤', 'error'); return; }
      const list = (fc.actions.customActions || []).slice(); const id = 'c' + Date.now().toString(36); list.push({ id, name, steps });
      fc.actions.customActions = list; await saveSettings({ customActions: list }); toast('已保存自定义动作'); paintSection();
    });
  };

  // 皮肤
  SECTIONS.theme = async () => {
    const s = fc.settings;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">APPEARANCE</span><h1>皮肤</h1><p>选择界面模式与强调色，设置会立即应用并保存在本机。</p></div></div>
    <div class="fc-panel"><h2 class="fc-h2">当前模式</h2><div class="fc-theme-now"><span class="fc-theme-chip" style="background:${(THEMES.find(t => t.id === s.theme) || THEMES[0]).sw[0]}"></span><b>${escA((THEMES.find(t => t.id === s.theme) || THEMES[0]).label)}</b><span class="fc-muted">· 强调色 ${escA(s.accent)}</span></div></div>
    <div class="fc-panel"><h2 class="fc-h2">选择模式</h2><div class="fc-theme-grid">${THEMES.map(t => `<button type="button" class="fc-theme-card ${s.theme === t.id ? 'active' : ''}" data-fc-theme="${t.id}"><span class="fc-theme-prev" style="background:${t.sw[0]}"><i style="background:${t.sw[1]}"></i><em style="background:${t.sw[2]}"></em></span><b>${t.label}</b><small>${t.desc}</small></button>`).join('')}</div></div>
    <div class="fc-panel"><h2 class="fc-h2">选择强调色</h2><div class="fc-swatch-row">${ACCENTS.map(c => `<button type="button" class="fc-swatch ${s.accent.toLowerCase() === c ? 'active' : ''}" data-fc-accent="${c}" style="background:${c}" title="${c}"></button>`).join('')}<input type="color" id="fcAccentCustom" value="${escA(s.accent)}" title="自定义强调色"></div><div class="fc-actions"><button type="button" class="btn" id="fcThemeReset">恢复默认皮肤</button></div></div></div>`;
  };
  BIND.theme = () => {
    $$w('[data-fc-theme]').forEach(b => b.addEventListener('click', async () => { await saveSettings({ theme: b.dataset.fcTheme }); paintSection(); }));
    $$w('[data-fc-accent]').forEach(b => b.addEventListener('click', async () => { await saveSettings({ accent: b.dataset.fcAccent }); paintSection(); }));
    $w('#fcAccentCustom')?.addEventListener('change', async e => { await saveSettings({ accent: e.target.value }); paintSection(); });
    $w('#fcThemeReset')?.addEventListener('click', async () => { await saveSettings({ theme: 'light', accent: '#c8563b' }); paintSection(); });
  };

  // 偏好设置
  const langOptionsHtml = () => { const cur = (fc.settings && fc.settings.language) || (window.MohI18n ? MohI18n.preference : 'auto'); const opts = window.MohI18n ? MohI18n.LANGUAGE_OPTIONS : [['auto', '跟随系统'], ['zh-CN', '简体中文']]; const sys = window.MohI18n && MohI18n.systemLocale ? ' · ' + MohI18n.systemLocale : ''; return opts.map(([v, l]) => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + l + (v === 'auto' ? sys : '') + '</option>').join(''); };
  const PREF_CATS = [['general', '常规'], ['display', '页面显示'], ['reading', '阅读'], ['printing', '打印'], ['index', '索引'], ['actions', '动作向导'], ['about', '语言与关于']];
  SECTIONS.prefs = async () => {
    const s = fc.settings;
    const cat = fc.prefsCat || 'general';
    let body = '';
    if (cat === 'general') body = `<div class="fc-kv-edit"><label class="fc-check-row"><input type="checkbox" id="prefRestore" ${s.restoreSession !== false ? 'checked' : ''}><span>启动时恢复上次会话（上次文档 / 页码 / 工作区）</span></label><label class="fc-check-row"><input type="checkbox" id="prefConfirm" ${s.confirmClose !== false ? 'checked' : ''}><span>关闭含未保存修改的文件时弹出确认</span></label><label class="fc-check-row"><input type="checkbox" id="prefDirtyDot" ${s.showDirtyDot !== false ? 'checked' : ''}><span>在文件标签上显示未保存红点</span></label><div class="fc-row"><div class="field"><label for="prefAutoSave">自动保存间隔（分钟，0 = 关闭）</label><input id="prefAutoSave" class="input" type="number" min="0" max="120" value="${Number(s.autoSaveInterval) || 0}"></div></div></div>`;
    else if (cat === 'display') body = `<div class="fc-row"><div class="field"><label for="prefZoom">默认缩放</label><select id="prefZoom" class="input"><option value="fit"${s.defaultZoom === 'fit' ? ' selected' : ''}>适应窗口宽度</option><option value="1"${String(s.defaultZoom) === '1' ? ' selected' : ''}>100%</option><option value="last"${s.defaultZoom === 'last' ? ' selected' : ''}>上次使用的缩放</option></select></div><div class="field"><label for="prefTheme">界面模式</label><select id="prefTheme" class="input">${THEMES.map(t => `<option value="${t.id}"${s.theme === t.id ? ' selected' : ''}>${t.label}</option>`).join('')}</select></div><div class="field"><label for="prefAccent">强调色</label><input id="prefAccent" type="color" value="${escA(s.accent)}"></div></div>`;
    else if (cat === 'reading') body = `<label class="fc-check-row"><input type="checkbox" id="prefReadingRestore" ${s.restoreSession !== false ? 'checked' : ''}><span>记住上次阅读位置（文档 / 页码 / 滚动位置）</span></label><div class="fc-note">${ico('info', 14)} 阅读位置保存在本机 reading-state.json 中。</div>`;
    else if (cat === 'printing') body = `<div class="fc-note">默认打印设置与「打印 / 打印机设置」页面共用；这里可快速修改。</div><div class="fc-row"><div class="field"><label for="prefPrinter">默认打印机</label><select id="prefPrinter" class="input">${printerOptions(s.print.printer)}</select></div><div class="field"><label for="prefCopies">份数</label><input id="prefCopies" class="input" type="number" min="1" max="99" value="${Number(s.print.copies) || 1}"></div><div class="field"><label for="prefDuplex">双面</label><select id="prefDuplex" class="input"><option value="simplex"${s.print.duplex === 'simplex' ? ' selected' : ''}>单面打印</option><option value="long-edge"${s.print.duplex === 'long-edge' ? ' selected' : ''}>双面 · 长边翻转</option><option value="short-edge"${s.print.duplex === 'short-edge' ? ' selected' : ''}>双面 · 短边翻转</option></select></div></div><div class="fc-row"><div class="field"><label for="prefPaper">纸张</label><select id="prefPaper" class="input">${['auto', 'A4', 'A3', 'A5', 'B5', 'LETTER'].map(x => `<option value="${x}"${s.print.paper === x ? ' selected' : ''}>${x === 'auto' ? '自动' : x}</option>`).join('')}</select></div><div class="field"><label for="prefOrient">方向</label><select id="prefOrient" class="input"><option value="auto"${s.print.orientation === 'auto' ? ' selected' : ''}>自动</option><option value="portrait"${s.print.orientation === 'portrait' ? ' selected' : ''}>纵向</option><option value="landscape"${s.print.orientation === 'landscape' ? ' selected' : ''}>横向</option></select></div><div class="field"><label for="prefContent">打印内容</label><select id="prefContent" class="input"><option value="document"${s.print.content === 'document' ? ' selected' : ''}>文档和标注</option><option value="document-only"${s.print.content === 'document-only' ? ' selected' : ''}>仅文档</option></select></div></div>`;
    else if (cat === 'index') body = `<label class="fc-check-row"><input type="checkbox" id="prefAutoIndex" ${s.index && s.index.autoIndexOnOpen ? 'checked' : ''}><span>从文件中心打开文档时自动建立全文索引</span></label><div class="fc-note">${ico('info', 14)} 索引为本地 SQLite 数据库，不会上传。</div>`;
    else if (cat === 'actions') body = `<div class="fc-note">${ico('info', 14)} 自定义动作在「文件 → 动作向导」中管理；已保存 ${(s.customActions || []).length} 个。</div><button type="button" class="btn" data-fc-nav="actions">${ico('spark', 15)} 打开动作向导</button>`;
    else body = `<div class="fc-kv"><span>产品</span><b>墨衡 PDF ${escA(state.health && state.health.version || '5.6.0')}</b><span>界面语言</span><b><select id="prefLang" class="input" style="display:inline-block;width:auto;height:28px;padding:0 6px">${langOptionsHtml()}</select></b><span>数据目录</span><b class="fc-mono">${escA(state.health && state.health.data_root || '')}</b><span>导出目录</span><b class="fc-mono">${escA(state.health && state.health.exports || '')}</b><span>本机引擎</span><b>${escA(state.health && state.health.python || '')}</b></div>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">PREFERENCES</span><h1>偏好设置</h1><p>按分类调整墨衡 PDF 的默认行为；设置保存在本机 settings.json。</p></div></div>
    <div class="fc-prefs"><nav class="fc-prefs-nav">${PREF_CATS.map(([id, label]) => `<button type="button" class="fc-prefs-tab ${cat === id ? 'active' : ''}" data-fc-prefcat="${id}">${ico('engine', 14)}<span>${label}</span></button>`).join('')}<button type="button" class="btn sm" id="fcPrefsOpen">打开「皮肤」图库</button></nav>
    <div class="fc-prefs-body"><h2 class="fc-h2">${escA((PREF_CATS.find(c => c[0] === cat) || [])[1] || '')}</h2>${body}<div class="fc-actions"><button type="button" class="btn primary" id="fcPrefsSave">${ico('save', 15)} 保存设置</button><button type="button" class="btn" id="fcPrefsReload">重新载入</button></div></div></div></div>`;
  };
  BIND.prefs = () => {
    $$w('[data-fc-prefcat]').forEach(b => b.addEventListener('click', () => { fc.prefsCat = b.dataset.fcPrefcat; paintSection(); }));
    $w('#fcPrefsOpen')?.addEventListener('click', () => goto('theme'));
    $w('#fcPrefsReload')?.addEventListener('click', async () => { await loadSettings(true); paintSection(); });
    $w('#fcPrefsSave')?.addEventListener('click', async () => {
      const s = fc.settings, cat = fc.prefsCat, patch = {};
      if (cat === 'general') { patch.restoreSession = !!$w('#prefRestore')?.checked; patch.confirmClose = !!$w('#prefConfirm')?.checked; patch.showDirtyDot = !!$w('#prefDirtyDot')?.checked; patch.autoSaveInterval = Math.max(0, Math.min(120, Number(val('#prefAutoSave')) || 0)); }
      else if (cat === 'display') { patch.defaultZoom = val('#prefZoom') || 'fit'; patch.theme = val('#prefTheme') || 'light'; patch.accent = val('#prefAccent') || s.accent; }
      else if (cat === 'reading') { patch.restoreSession = !!$w('#prefReadingRestore')?.checked; }
      else if (cat === 'printing') { patch.print = { printer: val('#prefPrinter') || '', copies: Math.max(1, Math.min(99, Number(val('#prefCopies')) || 1)), duplex: val('#prefDuplex') || 'simplex', paper: val('#prefPaper') || 'auto', orientation: val('#prefOrient') || 'auto', content: val('#prefContent') || 'document' }; }
      else if (cat === 'index') { patch.index = { autoIndexOnOpen: !!$w('#prefAutoIndex')?.checked }; }
      else if (cat === 'about') { patch.language = val('#prefLang') || (fc.settings && fc.settings.language) || 'auto'; }
      if (Object.keys(patch).length) { const saved = await saveSettings(patch); if (saved) { if (patch.language && window.MohI18n) await MohI18n.setLang(patch.language, false); toast('偏好设置已保存'); paintSection(); } }
      else toast('无需保存（当前分类没有可修改项）', 'ok', 2000);
    });
  };

  // 扩展
  SECTIONS.ext = async () => `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">EXTENSIONS</span><h1>扩展</h1><p>安装、启用、新建与管理本地扩展：扩展可增加命令（命令面板「扩展 · 名称」分组）、套件工作区按钮、自定义界面与自带 Python 后端接口（/api/ext/&lt;id&gt;/…）。</p></div></div>${window.MohExtensions ? MohExtensions.managerHtml() : '<div class="fc-empty">扩展宿主正在加载…</div>'}</div>`;

  // 文件文件夹
  SECTIONS.browse = async () => {
    let data = fc.browseData;
    try { data = await api('/api/browse' + (fc.browsePath ? `?path=${encodeURIComponent(fc.browsePath)}` : '')); fc.browseData = data; fc.browsePath = data.path; } catch (err) { data = { path: fc.browsePath || '', parent: '', places: [], entries: [] }; }
    const rows = (data.entries || []).map(e => `<tr><td>${e.is_dir ? ico('folder', 15) : ico('file', 15)} ${escA(e.name)}</td><td>${e.is_dir ? '文件夹' : (e.ext || '').replace('.', '').toUpperCase()}</td><td>${e.is_dir ? '—' : fmtBytes(e.size)}</td><td>${escA(e.modified || '')}</td><td><div class="fc-row-acts">${e.is_dir ? `<button type="button" class="btn sm" data-fc-browse-dir="${escA(e.path)}">进入</button>` : (e.openable ? `<button type="button" class="btn sm primary" data-fc-browse-open="${escA(e.path)}">打开</button>` : '')}<button type="button" class="btn sm" data-fc-reveal="${escA(e.path)}">定位</button></div></td></tr>`).join('') || `<tr><td colspan="5" class="fc-muted" style="text-align:center;padding:20px">这个文件夹里没有可显示的文档或子文件夹。</td></tr>`;
    return `<div class="fc-page"><div class="fc-head"><div><span class="fc-kicker">FILE FOLDER</span><h1>文件文件夹</h1><p>浏览本机文件夹并直接打开文档；支持 PDF / OFD / Office / CAD / 图片 / 文本 / 电子书。</p></div></div>
    <div class="fc-browse-bar"><div class="fc-places">${(data.places || []).map(p => `<button type="button" class="fc-place" data-fc-browse-dir="${escA(p.path)}">${ico('folder', 14)} ${escA(p.label)}</button>`).join('')}</div>
    <div class="fc-row"><div class="field" style="flex:1"><input id="fcBrowsePath" class="input fc-mono" value="${escA(data.path || '')}" spellcheck="false"></div><div class="field fc-field-end"><button type="button" class="btn" id="fcBrowseGo">${ico('arrowRight', 14)} 前往</button><button type="button" class="btn" id="fcBrowseUp">${ico('arrowLeft', 14)} 上一级</button><button type="button" class="btn" id="fcBrowseRefresh">${ico('refresh', 14)} 刷新</button><button type="button" class="btn" id="fcBrowseReveal">${ico('path', 14)} 在资源管理器中打开</button></div></div></div>
    <div class="fc-panel fc-browse-panel"><table class="fc-table"><thead><tr><th>名称</th><th style="width:100px">类型</th><th style="width:110px">大小</th><th style="width:150px">修改日期</th><th style="width:190px">操作</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  };
  BIND.browse = () => {
    const go = async (p) => { fc.browsePath = p || ''; fc.browseData = null; await paintSection(); };
    $$w('[data-fc-browse-dir]').forEach(b => b.addEventListener('click', () => go(b.dataset.fcBrowseDir)));
    $$w('[data-fc-browse-open]').forEach(b => b.addEventListener('click', async () => { try { await openDocPath(b.dataset.fcBrowseOpen); } catch (err) { fail(err); } }));
    $w('#fcBrowseGo')?.addEventListener('click', () => go(($w('#fcBrowsePath')?.value || '').trim()));
    $w('#fcBrowsePath')?.addEventListener('keydown', e => { if (e.key === 'Enter') go(($w('#fcBrowsePath')?.value || '').trim()); });
    $w('#fcBrowseUp')?.addEventListener('click', () => go(fc.browseData && fc.browseData.parent || fc.browsePath));
    $w('#fcBrowseRefresh')?.addEventListener('click', () => { fc.browseData = null; paintSection(); });
    $w('#fcBrowseReveal')?.addEventListener('click', async () => { try { await api('/api/reveal', { method: 'POST', body: { path: fc.browsePath } }); } catch (err) { fail(err); } });
  };

  // ───────────────────────────── 小工具 ─────────────────────────────
  function val(sel) { const el = $w(sel.startsWith('#') ? sel : '#' + sel); return el ? el.value : ''; }

  // ───────────────────────────── 全局事件（导航 / 定位 / 复制） ─────────────────────────────
  document.addEventListener('click', e => {
    const nav = e.target.closest && e.target.closest('[data-fc-nav]');
    if (nav) { e.preventDefault(); goto(nav.dataset.fcNav); return; }
    const rev = e.target.closest && e.target.closest('[data-fc-reveal]');
    if (rev) { e.preventDefault(); e.stopPropagation(); const p = rev.dataset.fcReveal || ''; if (p) revealPath(p).catch(err => fail(err)); return; }
    const cp = e.target.closest && e.target.closest('[data-fc-copy]');
    if (cp) { e.preventDefault(); copyText(cp.dataset.fcCopy || '', '文件路径'); return; }
    const hit = e.target.closest && e.target.closest('[data-fc-idx-open]');
    if (hit) {
      e.preventDefault();
      const id = hit.dataset.fcIdxOpen, page = Number(hit.dataset.page) || 0;
      (async () => {
        try {
          if (!state.docs.some(d => d.id === id)) { const info = await api('/api/docs/' + id); putDoc(info); }
          const target = docById(id);
          if (target) {
            await openDocById(id);
            state.page = Math.max(0, Math.min((state.doc && state.doc.page_count || 1) - 1, page));
            state.layout = null; state.layoutKey = null; syncPage();
            toast(`已跳到第 ${page + 1} 页`);
          }
        } catch (err) { fail(err); }
      })();
      return;
    }
  }, true);

  // 批量打印列表内联输入
  document.addEventListener('change', e => {
    const t = e.target; if (!t || !t.dataset) return;
    if (t.dataset.fcBatchPages !== undefined) { const i = Number(t.dataset.fcBatchPages); if (fc.batchFiles[i]) fc.batchFiles[i].pages = t.value.trim() || 'all'; }
    else if (t.dataset.fcBatchCopies !== undefined) { const i = Number(t.dataset.fcBatchCopies); if (fc.batchFiles[i]) fc.batchFiles[i].copies = Math.max(1, Math.min(99, Number(t.value) || 1)); }
  });
  document.addEventListener('click', e => {
    const rm = e.target.closest && e.target.closest('[data-fc-batch-remove]');
    if (rm) { const i = Number(rm.dataset.fcBatchRemove); fc.batchFiles.splice(i, 1); paintSection(); }
  });

  // 快捷键：Ctrl+, 打开偏好设置
  window.addEventListener('keydown', e => {
    const ctrl = e.ctrlKey || e.metaKey; if (!ctrl || e.shiftKey || e.altKey) return;
    if (e.key === ',' ) { e.preventDefault(); e.stopPropagation(); goto('prefs'); }
  }, true);

  // ───────────────────────────── 侧栏面板（页面 / 书签 / 注释 / 附件 / 工具箱） ─────────────────────────────
  let sideTab = 'pages';
  const SIDE_TABS = [['pages', '页面', 'pages'], ['bookmarks', '书签', 'check'], ['notes', '注释', 'edit'], ['attach', '附件', 'paperclip'], ['toolbox', '工具箱', 'layers']];
  function sideIcon(n) { if (n === 'paperclip') return '<svg class="ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5 12.5 20a5 5 0 0 1-7-7L14 4.5a3.5 3.5 0 0 1 5 5L10.5 18a2 2 0 0 1-3-3l8-8"/></svg>'; return ico(n, 18); }
  function sideTabsHtml() { return `<div class="sp-tabs" role="tablist" aria-label="侧栏面板">${SIDE_TABS.map(([id, label, icon]) => `<button type="button" class="sp-tab ${sideTab === id ? 'active' : ''}" data-sp-tab="${id}" title="${label}" aria-label="${label}">${sideIcon(icon)}<span>${label}</span></button>`).join('')}</div>`; }
  const originalRenderReadSidebar = window.renderReadSidebar;
  window.renderReadSidebar = function renderReadSidebarV56() {
    const el = $w('#pageSidebar'); const d = state.doc;
    if (!el || state.tab !== 'read') { return originalRenderReadSidebar.apply(this, arguments); }
    if (!d) { return originalRenderReadSidebar.apply(this, arguments); }
    if (sideTab === 'pages') {
      originalRenderReadSidebar.apply(this, arguments);
      if (el.querySelector('.sp-tabs')) return;
      el.insertAdjacentHTML('afterbegin', sideTabsHtml());
      return;
    }
    el.innerHTML = `<div class="side-head"><h3>${sideTab === 'bookmarks' ? '书签' : sideTab === 'notes' ? '注释' : sideTab === 'attach' ? '附件' : '常用工具箱'}</h3><span class="count">${d.page_count} 页</span></div>${sideTabsHtml()}<div class="sp-body" id="spBody"><div class="fc-loading">加载中…</div></div>`;
    paintSideBody();
  };
  async function paintSideBody() {
    const box = $w('#spBody'); const d = state.doc; if (!box || !d) return;
    if (sideTab === 'bookmarks') {
      const toc = d.toc || [];
      box.innerHTML = `<div class="sp-actions"><input id="spBmTitle" class="input" placeholder="给当前页加书签，如：重点"><button type="button" class="btn sm primary" id="spBmAdd">添加</button></div>${toc.length ? `<div class="sp-list">${toc.map(t => `<button type="button" class="sp-item" data-sp-goto="${t.page}"><span class="sp-item-ico">${ico('check', 14)}</span><span class="sp-item-main"><b>${escA(t.title)}</b><small>第 ${t.page} 页</small></span></button>`).join('')}</div>` : `<div class="sp-empty">当前文档还没有书签。输入标题并点「添加」可给第 ${state.page + 1} 页添加书签。</div>`}`;
      $w('#spBmAdd')?.addEventListener('click', async () => { const title = ($w('#spBmTitle')?.value || '').trim(); if (!title) { toast('请输入书签标题', 'error'); return; } try { const r = await api(`/api/docs/${d.id}/bookmarks/add`, { method: 'POST', body: { title, page: state.page + 1 } }); toast(r.message || '已添加书签'); const info = await api('/api/docs/' + d.id); putDoc(info); state.doc = info; renderAll(); paintSideBody(); } catch (err) { fail(err); } });
      return;
    }
    if (sideTab === 'notes') {
      let anns = []; try { anns = (await api(`/api/docs/${d.id}/annotations`)).annotations || []; } catch (_) {}
      box.innerHTML = `<div class="sp-actions"><textarea id="spNoteText" class="input" rows="2" placeholder="在第 ${state.page + 1} 页添加备注…"></textarea><button type="button" class="btn sm primary" id="spNoteAdd">添加注释</button></div>${anns.length ? `<div class="sp-list">${anns.map(a => `<div class="sp-item sp-note-item"><button type="button" class="sp-item-main" data-sp-goto="${a.page + 1}"><b>${escA(a.type)} · 第 ${a.page + 1} 页</b><small>${escA(a.content || '（无内容）')}</small></button><button type="button" class="btn sm" data-sp-note-del="${a.xref}" title="删除这条注释">删除</button></div>`).join('')}</div>` : `<div class="sp-empty">当前文档中没有注释。可在上方输入备注并添加到当前页。</div>`}`;
      $w('#spNoteAdd')?.addEventListener('click', async () => { const text = ($w('#spNoteText')?.value || '').trim(); if (!text) { toast('请输入注释内容', 'error'); return; } try { const r = await api(`/api/docs/${d.id}/annotations/add`, { method: 'POST', body: { page: state.page, text } }); toast(r.message || '已添加注释'); paintSideBody(); } catch (err) { fail(err); } });
      $$w('[data-sp-note-del]').forEach(b => b.addEventListener('click', async () => { try { await api(`/api/docs/${d.id}/annotations/delete`, { method: 'POST', body: { xref: Number(b.dataset.spNoteDel) } }); toast('已删除注释'); paintSideBody(); } catch (err) { fail(err); } }));
      return;
    }
    if (sideTab === 'attach') {
      let files = []; try { files = (await api(`/api/docs/${d.id}/attachments`)).attachments || []; } catch (_) {}
      box.innerHTML = `<div class="sp-actions"><label class="btn sm fc-file-btn">${ico('paperclip', 13)} 添加附件<input type="file" id="spAttFile" multiple></label></div>${files.length ? `<div class="sp-list">${files.map(f => `<div class="sp-item sp-note-item"><span class="sp-item-main"><b>${escA(f.filename || f.name)}</b><small>${fmtBytes(f.size || 0)}</small></span><button type="button" class="btn sm" data-sp-att-extract="${escA(f.name)}">提取</button><button type="button" class="btn sm" data-sp-att-del="${escA(f.name)}">删除</button></div>`).join('')}</div>` : `<div class="sp-empty">当前文档没有附件。点击「添加附件」把本地文件嵌入到 PDF 中。</div>`}`;
      $w('#spAttFile')?.addEventListener('change', async e => { const list = Array.from(e.target.files || []); e.target.value = ''; if (!list.length) return; try { for (const f of list) { const up = await api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f }); await api(`/api/docs/${d.id}/attachments/add`, { method: 'POST', body: { path: up.path } }); } toast('附件已嵌入当前文档'); paintSideBody(); } catch (err) { fail(err); } });
      $$w('[data-sp-att-extract]').forEach(b => b.addEventListener('click', async () => { try { const r = await api(`/api/docs/${d.id}/attachments/extract`, { method: 'POST', body: { name: b.dataset.spAttExtract } }); toast(r.message || '已提取附件'); revealPath(r.output || ''); } catch (err) { fail(err); } }));
      $$w('[data-sp-att-del]').forEach(b => b.addEventListener('click', async () => { try { await api(`/api/docs/${d.id}/attachments/delete`, { method: 'POST', body: { name: b.dataset.spAttDel } }); toast('已删除附件'); paintSideBody(); } catch (err) { fail(err); } }));
      return;
    }
    // 工具箱
    box.innerHTML = `<div class="sp-tools"><button type="button" class="sp-tool" data-sp-tool="edit-text"><b>修改文字</b><small>点击页面文字直接替换</small></button><button type="button" class="sp-tool" data-sp-tool="typing"><b>打字</b><small>落点后输入新文字</small></button><button type="button" class="sp-tool" data-sp-tool="highlight"><b>标亮</b><small>高亮 / 下划线 / 删除线</small></button><button type="button" class="sp-tool" data-sp-tool="objects"><b>编辑对象</b><small>文本块 / 图片 / 图形</small></button><button type="button" class="sp-tool" data-sp-tool="page-setup"><b>页面设置</b><small>页码 / 水印 / 页眉页脚</small></button><button type="button" class="sp-tool" data-sp-tool="ocr"><b>OCR 识别</b><small>扫描页生成可搜索文字层</small></button><button type="button" class="sp-tool" data-sp-tool="copy-page"><b>复制本页</b><small>表格保真到剪贴板</small></button><button type="button" class="sp-tool" data-sp-tool="convert"><b>格式转换</b><small>Word / Excel / 图片 / OFD</small></button></div>`;
  }
  document.addEventListener('click', e => {
    const tab = e.target.closest && e.target.closest('[data-sp-tab]');
    if (tab) { e.preventDefault(); e.stopPropagation(); sideTab = tab.dataset.spTab; if (state.tab === 'read') renderReadSidebar(); return; }
    const go = e.target.closest && e.target.closest('[data-sp-goto]');
    if (go) { e.preventDefault(); goToPage((Number(go.dataset.spGoto) || 1) - 1); return; }
    const tool = e.target.closest && e.target.closest('[data-sp-tool]');
    if (tool) {
      e.preventDefault(); const t = tool.dataset.spTool;
      if (t === 'edit-text') $w('#ribbon [data-action="edit-text-start"]')?.click();
      else if (t === 'typing') window.MohPageSetup && MohPageSetup.toggleTyping();
      else if (t === 'highlight') window.MohPageSetup && MohPageSetup.toggleHighlight();
      else if (t === 'objects') window.MohPageSetup && MohPageSetup.toggleObjectMode();
      else if (t === 'page-setup') window.MohPageSetup && MohPageSetup.open('numbers');
      else if (t === 'ocr') $w('#ribbon [data-action="run-ocr"]')?.click();
      else if (t === 'copy-page') $w('#ribbon [data-action="copy-page"]')?.click();
      else if (t === 'convert') switchTab('convert');
    }
  });

  // 初始化外观 + 打开文件中心入口
  (async () => { const s = await loadSettings(); applyAppearance(s); })();

  window.MohFileCenter = { render, goto, openDocPath, applyAppearance, state: fc, refreshSettings: () => loadSettings(true), openPrefs: () => goto('prefs') };
})();
