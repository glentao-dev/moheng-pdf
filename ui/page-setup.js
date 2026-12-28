/* 墨衡 PDF 5.5 · 页面设置面板（页码 / 页眉页脚 / 水印 / 背景 / 页面大小 / 裁剪 / 逆序与穿插 / 插入文件）
 * 以及阅读台全能编辑工具条（打字 / 标亮 / 编辑对象）。
 * 所有操作通过 /api/docs/<id>/page-setup 等接口写入当前工作副本，可撤销，原稿与历史版本不变。
 */
(() => {
  'use strict';
  const $w = s => document.querySelector(s);
  const $$w = s => Array.from(document.querySelectorAll(s));
  const escA = s => esc(String(s ?? ''));

  const FALLBACK = {
    fonts: [{ id: 'song', label: '宋体' }, { id: 'hei', label: '黑体' }, { id: 'kai', label: '楷体' }, { id: 'fang', label: '仿宋' }, { id: 'yahei', label: '微软雅黑' }, { id: 'deng', label: '等线' }, { id: 'helv', label: '西文无衬线 Helvetica' }, { id: 'tiro', label: '西文衬线 Times' }, { id: 'cour', label: '西文等宽 Courier' }],
    page_sizes: [['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['A6', 105, 148], ['B5', 176, 250], ['B4', 250, 353], ['16K', 185, 260], ['LETTER', 215.9, 279.4], ['LEGAL', 215.9, 355.6], ['CUSTOM', 210, 297]].map(([id, w, h]) => ({ id, label: id === 'CUSTOM' ? '自定义尺寸' : id, width_mm: w, height_mm: h })),
    number_styles: [{ id: 'arabic', label: '阿拉伯数字 1, 2, 3' }, { id: 'chinese', label: '中文数字 一, 二, 三' }, { id: 'roman-upper', label: '大写罗马数字 I, II, III' }, { id: 'roman-lower', label: '小写罗马数字 i, ii, iii' }, { id: 'letter-upper', label: '大写字母 A, B, C' }, { id: 'letter-lower', label: '小写字母 a, b, c' }],
    number_templates: [{ id: 'n', label: '纯页码', format: '{n}' }, { id: 'cn', label: '第 X 页', format: '第 {n} 页' }, { id: 'cn_total', label: '第 X 页 / 共 Y 页', format: '第 {n} 页 / 共 {total} 页' }, { id: 'dash', label: '- X -', format: '- {n} -' }, { id: 'slash', label: 'X / Y', format: '{n} / {total}' }, { id: 'custom', label: '自定义格式…', format: '' }],
    number_positions: [{ id: 'bottom-center', label: '页脚居中' }, { id: 'bottom-left', label: '页脚左侧' }, { id: 'bottom-right', label: '页脚右侧' }, { id: 'top-center', label: '页眉居中' }, { id: 'top-left', label: '页眉左侧' }, { id: 'top-right', label: '页眉右侧' }]
  };
  let catalog = null;
  async function ensureCatalog() {
    if (catalog) return catalog;
    try {
      const c = await api('/api/page-setup/catalog');
      catalog = { fonts: c.fonts?.length ? c.fonts : FALLBACK.fonts, page_sizes: c.page_sizes?.length ? c.page_sizes : FALLBACK.page_sizes, number_styles: c.number_styles?.length ? c.number_styles : FALLBACK.number_styles, number_templates: c.number_templates?.length ? c.number_templates : FALLBACK.number_templates, number_positions: c.number_positions?.length ? c.number_positions : FALLBACK.number_positions };
    } catch (_) { catalog = FALLBACK; }
    return catalog;
  }
  const cat = key => (catalog && catalog[key]) || FALLBACK[key];
  const optHtml = (list, sel) => list.map(it => `<option value="${escA(it.id)}"${String(it.id) === String(sel) ? ' selected' : ''}>${escA(it.label)}</option>`).join('');
  const fontSel = (id, sel = 'song') => `<select id="${id}" class="input">${optHtml(cat('fonts'), sel)}</select>`;
  const val = id => { const el = $w('#' + id); return el ? el.value : ''; };
  const num = (id, dflt = 0) => { const v = Number(val(id)); return Number.isFinite(v) ? v : dflt; };
  const chk = id => !!($w('#' + id) && $w('#' + id).checked);
  function fileToDataURL(file) {
    return new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || '')); fr.onerror = () => reject(new Error('读取图片失败')); fr.readAsDataURL(file); });
  }
  async function uploadRaw(file) {
    const res = await api(`/api/uploads?name=${encodeURIComponent(file.name || 'asset.bin')}`, { method: 'POST', raw: file });
    return res.path;
  }

  // ══════════════════════════ 页面设置弹窗 ══════════════════════════
  let ps = { tab: 'numbers', docId: '' };
  let psCatalog = null;
  const TAB_DEFS = [
    ['numbers', '页码', 'text'], ['header', '页眉页脚', 'text'], ['watermark', '水印', 'shield'],
    ['background', '背景', 'image'], ['size', '页面大小', 'fit'], ['crop', '裁剪页面', 'select'],
    ['order', '逆序与穿插', 'move'], ['insert', '插入文件', 'upload']
  ];

  async function open(tab) {
    if (!state.doc) { toast('请先打开文档，再使用页面设置', 'error'); return; }
    await ensureCatalog();
    ps.docId = state.doc.id;
    ps.tab = TAB_DEFS.some(t => t[0] === tab) ? tab : 'numbers';
    exitEditModes();
    renderSetupModal();
  }
  function renderSetupModal() {
    const d = state.doc; if (!d) return;
    showModal(`${modalHead('PAGE SETUP · 页面设置', '页面设置与版面编排', '设置写入当前工作副本并进入撤销链，原稿与已保存版本保持不变。页码范围支持 all、单页 2、区间 1-3 与组合 1,3-5。')}
      <div class="modal-body ps-body">
        <nav class="ps-nav" aria-label="页面设置分类">${TAB_DEFS.map(([id, label, icon]) => `<button type="button" class="ps-nav-btn ${ps.tab === id ? 'active' : ''}" data-ps-tab="${id}">${ico(icon, 16)}<span>${label}</span></button>`).join('')}</nav>
        <div class="ps-pane" id="psPane"></div>
      </div>`, 'page-setup-modal');
    $$w('#modalRoot [data-ps-tab]').forEach(btn => btn.addEventListener('click', () => { ps.tab = btn.dataset.psTab; renderSetupModal(); }));
    paintPane();
  }
  function paintPane() {
    const pane = $w('#psPane'); if (!pane) return;
    pane.innerHTML = PANES[ps.tab] ? PANES[ps.tab]() : '';
    if (BINDERS[ps.tab]) BINDERS[ps.tab]();
  }
  async function callSetup(body, busyText) {
    const d = state.doc; if (!d) return null;
    try {
      const res = await withBusy(busyText || '正在应用页面设置…', () => api(`/api/docs/${d.id}/page-setup`, { method: 'POST', body }));
      if (res.document) acceptInfo(res.document);
      toast(res.message || '页面设置已应用', 'ok', 4200);
      return res;
    } catch (err) { fail(err); return null; }
  }

  // ── 1. 页码 ──────────────────────────────────────────────
  const PANES = {};
  const BINDERS = {};
  PANES.numbers = () => `<form id="psNumbers" class="ps-form" autocomplete="off">
      <div class="ps-grid2">
        <div class="field"><label for="psNumPages">页码范围 <small>all 或 1-3,5</small></label><input id="psNumPages" class="input" value="all" placeholder="all / 1-3,5"></div>
        <div class="field"><label for="psNumPos">页码位置</label><select id="psNumPos" class="input">${optHtml(cat('number_positions'), 'bottom-center')}</select></div>
      </div>
      <div class="ps-grid3">
        <div class="field"><label for="psNumStyle">数字样式（格式化）</label><select id="psNumStyle" class="input">${optHtml(cat('number_styles'), 'arabic')}</select></div>
        <div class="field"><label for="psNumTpl">格式模板</label><select id="psNumTpl" class="input">${optHtml(cat('number_templates'), 'n')}</select></div>
        <div class="field"><label for="psNumFmt">格式字符串 <small>可用 {n} · {total}</small></label><input id="psNumFmt" class="input" value="{n}"></div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label for="psNumStart">起始页码</label><input id="psNumStart" class="input" type="number" min="0" max="99999" value="1"></div>
        <div class="field"><label for="psNumFont">字体</label>${fontSel('psNumFont', 'song')}</div>
        <div class="field"><label for="psNumSize">字号 pt</label><input id="psNumSize" class="input" type="number" min="5" max="96" step="0.5" value="10"></div>
        <div class="field"><label for="psNumColor">颜色</label><input id="psNumColor" class="input-color" type="color" value="#555555"></div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label for="psNumMx">左右边距 mm</label><input id="psNumMx" class="input" type="number" min="0" max="80" value="14"></div>
        <div class="field"><label for="psNumMy">上下边距 mm</label><input id="psNumMy" class="input" type="number" min="0" max="80" value="10"></div>
        <div class="field ps-check"><label><input id="psNumBold" type="checkbox"> 加粗</label></div>
        <div class="field ps-check"><label><input id="psNumSkip" type="checkbox"> 跳过第一页</label></div>
      </div>
      <div class="ps-note">${ico('info', 14)} <b>添加页码 / 格式化页码：</b>数字样式支持阿拉伯数字、中文数字（一、二、三）、罗马数字（I / i）与字母（A / a）；格式模板可选“第 X 页 / 共 Y 页”“- X -”“X / Y”或自定义 <code>{n}</code>、<code>{total}</code>。起始页码可设为任意数字，页码绘制在所选页面上方，可随时撤销。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="submit" class="btn accent">${ico('check', 15)} 写入页码</button></div>
    </form>`;
  BINDERS.numbers = () => {
    $w('#psNumTpl')?.addEventListener('change', () => { const t = cat('number_templates').find(x => x.id === $w('#psNumTpl').value); if (t && t.id !== 'custom') $w('#psNumFmt').value = t.format; else $w('#psNumFmt')?.focus(); });
    $w('#psNumbers')?.addEventListener('submit', async e => {
      e.preventDefault();
      await callSetup({ op: 'page_numbers', pages: val('psNumPages').trim() || 'all', position: val('psNumPos'), num_style: val('psNumStyle'), format: val('psNumFmt').trim() || '{n}', start: num('psNumStart', 1), size: num('psNumSize', 10), color: val('psNumColor') || '#555555', font: val('psNumFont') || 'song', bold: chk('psNumBold'), skip_first: chk('psNumSkip'), margin_x_mm: num('psNumMx', 14), margin_y_mm: num('psNumMy', 10) }, '正在写入页码…');
    });
  };

  // ── 2. 页眉页脚 ───────────────────────────────────────────
  const hfPart = (prefix, title, icon) => `<div class="ps-section">
      <div class="ps-section-title">${ico(icon, 15)} ${title}</div>
      <div class="ps-grid3">
        <div class="field"><label>左侧</label><input id="${prefix}Left" class="input" placeholder="如：{title}"></div>
        <div class="field"><label>居中</label><input id="${prefix}Center" class="input" placeholder="可留空"></div>
        <div class="field"><label>右侧</label><input id="${prefix}Right" class="input" placeholder="如：第 {page} / {total} 页"></div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label>字体</label>${fontSel(prefix + 'Font', 'song')}</div>
        <div class="field"><label>字号 pt</label><input id="${prefix}Size" class="input" type="number" min="5" max="72" value="9"></div>
        <div class="field"><label>颜色</label><input id="${prefix}Color" class="input-color" type="color" value="#555555"></div>
        <div class="field"><label>边距 mm</label><input id="${prefix}Margin" class="input" type="number" min="0" max="80" value="10"></div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label>左右边距 mm</label><input id="${prefix}Mx" class="input" type="number" min="0" max="80" value="14"></div>
        <div class="field ps-check"><label><input id="${prefix}Line" type="checkbox"> 显示分隔线</label></div>
        <div class="field ps-check"><label><input id="${prefix}Bold" type="checkbox"> 加粗</label></div>
      </div>
    </div>`;
  PANES.header = () => `<form id="psHfForm" class="ps-form" autocomplete="off">
      <div class="field"><label for="psHfPages">页码范围 <small>all 或 1-3,5</small></label><input id="psHfPages" class="input" value="all"></div>
      ${hfPart('psHdr', '页眉（页面顶部）', 'arrowRight')}
      ${hfPart('psFtr', '页脚（页面底部）', 'arrowLeft')}
      <div class="ps-note">${ico('info', 14)} 占位符：<code>{page}</code> 当前页码、<code>{total}</code> 总页数、<code>{title}</code> 文档标题、<code>{date}</code> 当前日期。留空的部分不绘制；页眉页脚会叠加到所选页面，可撤销。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="submit" class="btn accent">${ico('check', 15)} 写入页眉 / 页脚</button></div>
    </form>`;
  BINDERS.header = () => {
    $w('#psHfForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const part = p => ({ left: val(p + 'Left'), center: val(p + 'Center'), right: val(p + 'Right'), font: val(p + 'Font') || 'song', size: num(p + 'Size', 9), color: val(p + 'Color') || '#555555', margin_mm: num(p + 'Margin', 10), margin_x_mm: num(p + 'Mx', 14), line: chk(p + 'Line'), bold: chk(p + 'Bold') });
      await callSetup({ op: 'header_footer', pages: val('psHfPages').trim() || 'all', header: part('psHdr'), footer: part('psFtr') }, '正在写入页眉页脚…');
    });
  };

  // ── 3. 水印 ──────────────────────────────────────────────
  PANES.watermark = () => `<form id="psWmForm" class="ps-form" autocomplete="off">
      <div class="ps-grid3">
        <div class="field"><label for="psWmKind">水印类型</label><select id="psWmKind" class="input"><option value="text">文字水印</option><option value="image">图片水印</option></select></div>
        <div class="field"><label for="psWmPages">页码范围</label><input id="psWmPages" class="input" value="all"></div>
        <div class="field"><label for="psWmOpacity">不透明度 % <small>2–100</small></label><input id="psWmOpacity" class="input" type="number" min="2" max="100" value="16"></div>
      </div>
      <div id="psWmTextFields" class="ps-section">
        <div class="ps-section-title">${ico('text', 15)} 文字水印</div>
        <div class="ps-grid3">
          <div class="field"><label for="psWmText">水印文字 <small>最多 80 字</small></label><input id="psWmText" class="input" value="内部资料" maxlength="80"></div>
          <div class="field"><label for="psWmFont">字体</label>${fontSel('psWmFont', 'hei')}</div>
          <div class="field"><label for="psWmSize">字号 pt</label><input id="psWmSize" class="input" type="number" min="8" max="300" value="44"></div>
        </div>
        <div class="ps-grid4">
          <div class="field"><label for="psWmColor">颜色</label><input id="psWmColor" class="input-color" type="color" value="#9AA0A6"></div>
          <div class="field ps-check"><label><input id="psWmBold" type="checkbox"> 加粗</label></div>
          <div class="field"><label for="psWmGapX">水平间距 pt <small>0=自动</small></label><input id="psWmGapX" class="input" type="number" min="0" max="2000" value="0"></div>
          <div class="field"><label for="psWmGapY">垂直间距 pt <small>0=自动</small></label><input id="psWmGapY" class="input" type="number" min="0" max="2000" value="0"></div>
        </div>
      </div>
      <div id="psWmImageFields" class="ps-section" hidden>
        <div class="ps-section-title">${ico('image', 15)} 图片水印（PNG / JPG 等）</div>
        <div class="ps-grid2">
          <div class="field"><label for="psWmFile">选择图片</label><input id="psWmFile" type="file" accept="image/*"></div>
          <div class="field"><label for="psWmScale">宽度占比 % <small>相对页宽</small></label><input id="psWmScale" class="input" type="number" min="2" max="300" value="32"></div>
        </div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label for="psWmAngle">旋转角度 °</label><input id="psWmAngle" class="input" type="number" min="-180" max="180" value="30"></div>
        <div class="field ps-check"><label><input id="psWmTile" type="checkbox" checked> 平铺整页</label></div>
        <div class="field"><label for="psWmX">水平位置 % <small>非平铺时</small></label><input id="psWmX" class="input" type="number" min="0" max="100" value="50"></div>
        <div class="field"><label for="psWmY">垂直位置 % <small>非平铺时</small></label><input id="psWmY" class="input" type="number" min="0" max="100" value="50"></div>
      </div>
      <div class="ps-note">${ico('info', 14)} 文字水印默认以 30° 平铺整页，不透明度 16%；取消“平铺整页”后按水平/垂直位置放置单个水印。图片水印按“宽度占比”缩放，可旋转、平铺。添加后可点「移除最近水印」还原到添加前的快照。</div>
      <div id="psWmList" class="ps-list"></div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="button" class="btn" id="psWmRemove">${ico('undo', 14)} 移除最近水印</button><button type="submit" class="btn accent">${ico('check', 15)} 添加水印</button></div>
    </form>`;
  async function loadWmList() {
    const box = $w('#psWmList'); if (!box || !state.doc) return;
    try {
      const r = await api(`/api/docs/${state.doc.id}/watermarks`);
      const list = r.watermarks || [];
      box.innerHTML = list.length ? list.slice().reverse().map(w => `<div class="ps-list-item">${ico(w.kind === 'image' ? 'image' : 'text', 13)}<span>${escA(w.label || '水印')}</span><span class="ps-badge">${escA(w.created_at || '')}</span></div>`).join('') : `<div class="ps-status-line">当前文档还没有通过本面板添加的水印记录。</div>`;
    } catch (_) { box.innerHTML = ''; }
  }
  BINDERS.watermark = () => {
    const kind = $w('#psWmKind');
    const sync = () => { const img = kind && kind.value === 'image'; if ($w('#psWmTextFields')) $w('#psWmTextFields').hidden = img; if ($w('#psWmImageFields')) $w('#psWmImageFields').hidden = !img; };
    kind?.addEventListener('change', sync); sync();
    loadWmList();
    $w('#psWmRemove')?.addEventListener('click', async () => {
      const d = state.doc; if (!d) return;
      const res = await callSetup({ op: 'watermark_remove' }, '正在移除最近水印…');
      if (res) paintPane();
    });
    $w('#psWmForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const k = kind?.value === 'image' ? 'image' : 'text';
      const body = { op: 'watermark', kind: k, pages: val('psWmPages').trim() || 'all', opacity: num('psWmOpacity', 16) / 100, angle: num('psWmAngle', 30), tile: chk('psWmTile'), x: num('psWmX', 50) / 100, y: num('psWmY', 50) / 100, gap_x: num('psWmGapX', 0), gap_y: num('psWmGapY', 0) };
      if (k === 'image') {
        const f = $w('#psWmFile')?.files?.[0]; if (!f) { toast('请先选择一张图片作为水印', 'error'); return; }
        try { body.image_data = await fileToDataURL(f); } catch (err) { fail(err); return; }
        body.scale = num('psWmScale', 32) / 100;
      } else {
        body.text = val('psWmText').trim(); if (!body.text) { toast('请输入水印文字', 'error'); return; }
        body.size = num('psWmSize', 44); body.color = val('psWmColor') || '#9AA0A6'; body.font = val('psWmFont') || 'hei'; body.bold = chk('psWmBold');
      }
      const res = await callSetup(body, k === 'image' ? '正在添加图片水印…' : '正在添加文字水印…');
      if (res) paintPane();
    });
  };

  // ── 4. 背景 ──────────────────────────────────────────────
  PANES.background = () => `<form id="psBgForm" class="ps-form" autocomplete="off">
      <div class="ps-grid3">
        <div class="field"><label for="psBgKind">背景类型</label><select id="psBgKind" class="input"><option value="color">纯色背景</option><option value="gradient">渐变背景</option><option value="image">图片背景</option></select></div>
        <div class="field"><label for="psBgPages">页码范围</label><input id="psBgPages" class="input" value="all"></div>
        <div class="field"><label for="psBgOpacity">不透明度 %</label><input id="psBgOpacity" class="input" type="number" min="2" max="100" value="100"></div>
      </div>
      <div id="psBgColorFields" class="ps-section">
        <div class="ps-section-title">${ico('image', 15)} 颜色与渐变</div>
        <div class="ps-grid3">
          <div class="field"><label for="psBgColor">主颜色</label><input id="psBgColor" class="input-color" type="color" value="#FBF3E4"></div>
          <div class="field"><label for="psBgColor2">渐变终色</label><input id="psBgColor2" class="input-color" type="color" value="#FFFFFF"></div>
          <div class="field"><label for="psBgAngle">渐变角度 ° <small>0=向右 · 90=向下</small></label><input id="psBgAngle" class="input" type="number" min="0" max="360" value="135"></div>
        </div>
      </div>
      <div id="psBgImageFields" class="ps-section" hidden>
        <div class="ps-section-title">${ico('image', 15)} 图片背景</div>
        <div class="ps-grid3">
          <div class="field"><label for="psBgFile">选择图片</label><input id="psBgFile" type="file" accept="image/*"></div>
          <div class="field"><label for="psBgMode">铺放方式</label><select id="psBgMode" class="input"><option value="fill">拉伸铺满整页</option><option value="contain">按比例完整显示</option><option value="center">原尺寸居中</option><option value="tile">平铺重复</option></select></div>
          <div class="field"><label for="psBgScale">缩放倍率 <small>平铺 / 居中时生效</small></label><input id="psBgScale" class="input" type="number" min="0.05" max="5" step="0.05" value="1"></div>
        </div>
      </div>
      <div class="ps-note">${ico('info', 14)} 背景绘制在页面正文下方（overlay=False），不会盖住原文；图片背景可调不透明度。渐变在 主颜色 → 渐变终色 之间沿角度线性过渡。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="submit" class="btn accent">${ico('check', 15)} 设置背景</button></div>
    </form>`;
  BINDERS.background = () => {
    const kind = $w('#psBgKind');
    const sync = () => { const k = kind?.value || 'color'; if ($w('#psBgColorFields')) $w('#psBgColorFields').hidden = k === 'image'; if ($w('#psBgImageFields')) $w('#psBgImageFields').hidden = k !== 'image'; };
    kind?.addEventListener('change', sync); sync();
    $w('#psBgForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const k = kind?.value || 'color';
      const body = { op: 'background', kind: k, pages: val('psBgPages').trim() || 'all', opacity: num('psBgOpacity', 100) / 100 };
      if (k === 'image') {
        const f = $w('#psBgFile')?.files?.[0]; if (!f) { toast('请先选择一张背景图片', 'error'); return; }
        try { body.image_data = await fileToDataURL(f); } catch (err) { fail(err); return; }
        body.mode = val('psBgMode') || 'fill'; body.scale = num('psBgScale', 1) || 1;
      } else if (k === 'gradient') {
        body.color = val('psBgColor') || '#FBF3E4'; body.color2 = val('psBgColor2') || '#FFFFFF'; body.angle = num('psBgAngle', 135);
      } else {
        body.color = val('psBgColor') || '#FBF3E4';
      }
      await callSetup(body, '正在设置页面背景…');
    });
  };

  // ── 5. 页面大小 ──────────────────────────────────────────
  PANES.size = () => `<form id="psSizeForm" class="ps-form" autocomplete="off">
      <div class="ps-grid3">
        <div class="field"><label for="psSizeSel">目标纸张尺寸</label><select id="psSizeSel" class="input">${optHtml(cat('page_sizes'), 'A4')}</select></div>
        <div class="field"><label for="psSizeW">自定义宽 mm <small>选 CUSTOM 时生效</small></label><input id="psSizeW" class="input" type="number" min="20" max="3000" value="210"></div>
        <div class="field"><label for="psSizeH">自定义高 mm</label><input id="psSizeH" class="input" type="number" min="20" max="3000" value="297"></div>
      </div>
      <div class="ps-grid4">
        <div class="field"><label for="psSizeOrient">方向</label><select id="psSizeOrient" class="input"><option value="auto">自动（保持原方向）</option><option value="portrait">纵向</option><option value="landscape">横向</option></select></div>
        <div class="field"><label for="psSizeFit">内容适应方式</label><select id="psSizeFit" class="input"><option value="contain">按比例缩放并居中（推荐）</option><option value="stretch">拉伸填满新页面</option><option value="crop">保持原比例并居中裁切</option></select></div>
        <div class="field"><label for="psSizeMargin">页边距 mm</label><input id="psSizeMargin" class="input" type="number" min="0" max="60" value="0"></div>
        <div class="field"><label for="psSizePages">页码范围</label><input id="psSizePages" class="input" value="all"></div>
      </div>
      <div class="ps-note">${ico('info', 14)} 页面大小调节对所选页生效，其余页保持原样。常用纸型：A0–A6、B4–B6、16K、LETTER、LEGAL、TABLOID，或自定义宽高（毫米）。「按比例缩放并居中」保证内容不变形；「保持原比例并居中裁切」不缩放，把超出的部分裁掉。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="submit" class="btn accent">${ico('check', 15)} 调整页面大小</button></div>
    </form>`;
  BINDERS.size = () => {
    const sel = $w('#psSizeSel');
    sel?.addEventListener('change', () => { const s = cat('page_sizes').find(x => x.id === sel.value); if (s && sel.value !== 'CUSTOM') { $w('#psSizeW').value = s.width_mm; $w('#psSizeH').value = s.height_mm; } });
    $w('#psSizeForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      await callSetup({ op: 'resize', pages: val('psSizePages').trim() || 'all', size: val('psSizeSel') || 'A4', width_mm: num('psSizeW', 210), height_mm: num('psSizeH', 297), orientation: val('psSizeOrient') || 'auto', fit: val('psSizeFit') || 'contain', margin_mm: num('psSizeMargin', 0) }, '正在调整页面大小…');
    });
  };

  // ── 6. 裁剪页面 ──────────────────────────────────────────
  PANES.crop = () => `<form id="psCropForm" class="ps-form" autocomplete="off">
      <div class="ps-grid3">
        <div class="field"><label for="psCropPages">页码范围</label><input id="psCropPages" class="input" value="all"></div>
        <div class="field"><label for="psCropMode">裁剪方式</label><select id="psCropMode" class="input"><option value="cropbox">仅设置显示区域（CropBox，可恢复）</option><option value="permanent">永久裁掉框外内容</option></select></div>
      </div>
      <div class="ps-section">
        <div class="ps-section-title">${ico('select', 15)} 按四边边距裁剪（毫米）</div>
        <div class="ps-grid4">
          <div class="field"><label for="psCropTop">上</label><input id="psCropTop" class="input" type="number" min="0" step="0.5" value="0"></div>
          <div class="field"><label for="psCropBottom">下</label><input id="psCropBottom" class="input" type="number" min="0" step="0.5" value="0"></div>
          <div class="field"><label for="psCropLeft">左</label><input id="psCropLeft" class="input" type="number" min="0" step="0.5" value="0"></div>
          <div class="field"><label for="psCropRight">右</label><input id="psCropRight" class="input" type="number" min="0" step="0.5" value="0"></div>
        </div>
      </div>
      <div class="ps-section">
        <div class="ps-section-title">${ico('fit', 15)} 或按百分比指定保留区域（可选，填写后覆盖边距）</div>
        <div class="ps-grid4">
          <div class="field"><label for="psCropX0">左边界 %</label><input id="psCropX0" class="input" type="number" min="0" max="100" placeholder="如 5"></div>
          <div class="field"><label for="psCropY0">上边界 %</label><input id="psCropY0" class="input" type="number" min="0" max="100" placeholder="如 5"></div>
          <div class="field"><label for="psCropX1">右边界 %</label><input id="psCropX1" class="input" type="number" min="0" max="100" placeholder="如 95"></div>
          <div class="field"><label for="psCropY1">下边界 %</label><input id="psCropY1" class="input" type="number" min="0" max="100" placeholder="如 95"></div>
        </div>
      </div>
      <div class="ps-note">${ico('info', 14)} 「仅设置显示区域」只调整页面 CropBox，可随时用「恢复完整页面」还原；「永久裁掉框外内容」会生成只保留裁剪区域的新页面内容，裁掉的部分不再保留（可撤销）。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="button" class="btn" id="psCropReset">${ico('undo', 14)} 恢复完整页面</button><button type="submit" class="btn accent">${ico('check', 15)} 应用裁剪</button></div>
    </form>`;
  BINDERS.crop = () => {
    $w('#psCropReset')?.addEventListener('click', async () => { await callSetup({ op: 'crop', pages: val('psCropPages').trim() || 'all', mode: 'cropbox', reset: true }, '正在恢复完整页面…'); });
    $w('#psCropForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const body = { op: 'crop', pages: val('psCropPages').trim() || 'all', mode: val('psCropMode') || 'cropbox', margins: { top: num('psCropTop', 0), bottom: num('psCropBottom', 0), left: num('psCropLeft', 0), right: num('psCropRight', 0) } };
      const x0 = val('psCropX0').trim(), y0 = val('psCropY0').trim(), x1 = val('psCropX1').trim(), y1 = val('psCropY1').trim();
      if (x0 !== '' || y0 !== '' || x1 !== '' || y1 !== '') {
        if (x0 === '' || y0 === '' || x1 === '' || y1 === '') { toast('自定义区域需要同时填写四个边界百分比', 'error'); return; }
        body.rect = [Number(x0) / 100, Number(y0) / 100, Number(x1) / 100, Number(y1) / 100];
      }
      await callSetup(body, '正在裁剪页面…');
    });
  };

  // ── 7. 逆页序与穿插 ──────────────────────────────────────
  PANES.order = () => `<div class="ps-form" autocomplete="off">
      <div class="ps-section">
        <div class="ps-section-title">${ico('text', 15)} 页码范围 <small class="ps-preset">逆页序：所选页在各自位置内倒序</small></div>
        <div class="field"><input id="psOrderPages" class="input" value="all" placeholder="all 或 1-3,5"></div>
      </div>
      <div class="ps-section">
        <div class="ps-section-title">${ico('move', 15)} 1 · 逆页序编排</div>
        <div class="ps-hint">把所选范围内的页面按逆序重新排列（例如 1-8 → 8,7,6,5,4,3,2,1）；只作用于所选页，其它页位置不变。</div>
        <div><button type="button" class="btn" id="psOrdReverse">${ico('undo', 15)} 逆页序编排</button></div>
      </div>
      <div class="ps-section">
        <div class="ps-section-title">${ico('merge', 15)} 2 · 双面文件单面扫描 · 穿插成稿（交叉合并）</div>
        <div class="ps-grid2">
          <div class="field"><label for="psOrdMode">穿插方式</label><select id="psOrdMode" class="input"><option value="halves">两半穿插（正面整沓 → 翻面背面整沓）</option><option value="piles">多堆轮转穿插（一次扫了多沓）</option></select></div>
          <div class="field"><label for="psOrdPiles">分成几沓 <small>仅“多堆轮转”生效，2–12</small></label><input id="psOrdPiles" class="input" type="number" min="2" max="12" value="2"></div>
        </div>
        <div class="ps-form">
          <label class="ps-status-line"><input type="checkbox" id="psOrdBackRev" checked> 翻面后后半部分顺序相反（双面转单面扫描最常见：第 1 页与最后 1 页配对，恢复自然页序）</label>
          <label class="ps-status-line"><input type="checkbox" id="psOrdRevTail" checked> 多堆轮转时第 2…k 沓按逆序参与轮转</label>
        </div>
        <div class="ps-hint">示例：单面扫描得到 8 张图像 [正1,正2,正3,正4, 背1,背2,背3,背4]，勾选“后半顺序相反”后穿插为 [正1,背1,正2,背2,…]；若扫描时背面顺序本就不变，请取消勾选。</div>
        <div><button type="button" class="btn accent" id="psOrdInterleave">${ico('merge', 15)} 按穿插规则重排成稿</button></div>
      </div>
      <div class="ps-note">${ico('info', 14)} 重排只调整页序，不改变任何页面的内容；不弹出确认，执行后可在顶部「撤销」或「保存版本」，也可在缩略图总览中继续拖拽微调。</div>
    </div>`;
  BINDERS.order = () => {
    $w('#psOrdReverse')?.addEventListener('click', async () => {
      const res = await callSetup({ op: 'reverse', pages: val('psOrderPages').trim() || 'all' }, '正在逆页序编排…');
      if (res) { ps.tab = 'order'; renderSetupModal(); }
    });
    $w('#psOrdInterleave')?.addEventListener('click', async () => {
      const res = await callSetup({ op: 'interleave', pages: val('psOrderPages').trim() || 'all', mode: val('psOrdMode') || 'halves', piles: num('psOrdPiles', 2), back_reverse: chk('psOrdBackRev'), reverse_tail: chk('psOrdRevTail') }, '正在按穿插规则重排成稿…');
      if (res) { ps.tab = 'order'; renderSetupModal(); }
    });
  };

  // ── 8. 插入文件 ──────────────────────────────────────────
  PANES.insert = () => `<form id="psInsForm" class="ps-form" autocomplete="off">
      <div class="ps-section">
        <div class="ps-section-title">${ico('upload', 15)} 选择要插入到当前文档的文件</div>
        <div class="field"><label for="psInsFiles">支持 PDF、OFD、Word / Excel / PPT、图片（PNG / JPG / WEBP / BMP / TIFF）、TXT / Markdown / HTML、DXF / DWG 等</label><input id="psInsFiles" type="file" multiple accept=".pdf,.ofd,.docx,.doc,.xlsx,.xls,.pptx,.odt,.ods,.odp,.rtf,.txt,.md,.markdown,.html,.htm,.wps,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif,.svg,.dxf,.dwg,.csv"></div>
        <div class="ps-hint">可一次选择多个文件，按选择顺序插入；PDF / OFD 保留原有页面尺寸与内容，Office / 图片等先转为 PDF 再插入。每个文件全部页面都会插入到指定位置。</div>
      </div>
      <div class="ps-grid2">
        <div class="field"><label for="psInsPos">插入位置</label><select id="psInsPos" class="input"><option value="end">追加到文档末尾</option><option value="after">插入到当前页（第 ${state.page + 1} 页）之后</option><option value="start">插入到文档开头</option><option value="custom">插入到指定页码之前…</option></select></div>
        <div class="field"><label for="psInsPosNum">指定页码 <small>仅“指定页码之前”生效</small></label><input id="psInsPosNum" class="input" type="number" min="1" max="${Math.max(1, state.doc ? state.doc.page_count + 1 : 1)}" value="${Math.min((state.doc ? state.doc.page_count + 1 : 1), state.page + 1)}"></div>
      </div>
      <div class="ps-note">${ico('info', 14)} 当前文档共 <b>${state.doc ? state.doc.page_count : 0} 页</b>。插入的是当前工作副本（含未保存修改），不会改动来源文件；插入后可撤销或保存版本。</div>
      <div class="ps-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="submit" class="btn accent">${ico('upload', 15)} 插入所选文件</button></div>
    </form>`;
  BINDERS.insert = () => {
    $w('#psInsForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const d = state.doc; if (!d) return;
      const files = Array.from($w('#psInsFiles')?.files || []);
      if (!files.length) { toast('请先选择要插入的文件', 'error'); return; }
      const sel = val('psInsPos') || 'end';
      let position = null;
      if (sel === 'after') position = Math.min(state.page + 1, d.page_count);
      else if (sel === 'start') position = 0;
      else if (sel === 'custom') { const n = Math.round(num('psInsPosNum', 1)); if (n < 1 || n > d.page_count + 1) { toast(`指定页码需在 1–${d.page_count + 1} 之间`, 'error'); return; } position = n - 1; }
      try {
        const paths = await withBusy(`正在上传 ${files.length} 个文件…`, async () => { const out = []; for (const f of files) out.push(await uploadRaw(f)); return out; });
        const res = await withBusy('正在转换并插入文件…', () => api(`/api/docs/${d.id}/page-setup`, { method: 'POST', body: { op: 'insert_files', files: paths.map(p => ({ path: p })), position } }));
        if (res.document) { acceptInfo(res.document); toast(res.message || `已插入 ${files.length} 个文件`, 'ok', 4600); }
        ps.tab = 'insert'; renderSetupModal();
      } catch (err) { fail(err); }
    });
  };

  // ══════════════════════════ 阅读台：打字 / 标亮 / 编辑对象 ══════════════════════════
  let floatEl = null, typingPos = null, hlDrag = null, objCache = [];
  function ensureFloat() {
    if (!floatEl) { floatEl = document.createElement('div'); floatEl.id = 'psFloat'; floatEl.className = 'ps-float'; floatEl.hidden = true; document.body.appendChild(floatEl); }
    return floatEl;
  }
  function hideFloat() { if (floatEl) { floatEl.hidden = true; floatEl.innerHTML = ''; } }
  function clearSurfaceModes() { document.body.classList.remove('ps-type-mode', 'ps-hl-mode', 'ps-obj-mode'); }
  function clearMarkers() { document.querySelectorAll('.ps-type-marker,.ps-object-layer,.ps-hl-sel,#psInlineEditor').forEach(n => n.remove()); }
  function exitEditModes() {
    state.typingMode = false; state.hlMode = false; state.objMode = false;
    typingPos = null; state.typingPos = null; hlDrag = null; objCache = [];
    clearSurfaceModes(); clearMarkers(); hideFloat(); syncEditButtons();
  }
  function syncEditButtons() {
    const map = [['type-text-start', 'typingMode'], ['highlight-start', 'hlMode'], ['object-edit-start', 'objMode']];
    map.forEach(([act, key]) => document.querySelectorAll(`#ribbon [data-action="${act}"]`).forEach(b => b.classList.toggle('active', !!state[key])));
  }

  // ── 打字 ────────────────────────────────────────────────
  async function toggleTyping(force) {
    if (!state.doc) { toast('请先打开文档', 'error'); return; }
    const want = force !== undefined ? force : !state.typingMode;
    if (!want) { exitEditModes(); return; }
    if (state.tab !== 'read') switchTab('read');
    await ensureCatalog();
    state.typingMode = true; state.hlMode = false; state.objMode = false; state.regionMode = false; state.editTextMode = false; state.posMode = false;
    try { window.MohRich && MohRich.syncModes && MohRich.syncModes(); } catch (_) {}
    clearSurfaceModes(); clearMarkers(); document.body.classList.add('ps-type-mode');
    typingPos = null; state.typingPos = null;
    const f = ensureFloat();
    f.innerHTML = `<div class="psf-title">${ico('text', 15)} 打字 · 先在页面上单击落点，再输入文字</div>
      <div class="psf-field"><span>字体</span><select id="psTypeFont">${optHtml(cat('fonts'), 'song')}</select></div>
      <div class="psf-field"><span>字号 pt</span><input id="psTypeSize" type="number" min="5" max="200" value="18" style="width:72px"></div>
      <div class="psf-field"><span>颜色</span><input id="psTypeColor" type="color" value="#1d4ed8"></div>
      <div class="psf-field"><span>方向</span><select id="psTypeRotate"><option value="0">横排 0°</option><option value="90">竖排 90°</option><option value="180">倒转 180°</option><option value="270">竖排 270°</option></select></div>
      <div class="psf-field"><span>对齐</span><select id="psTypeAlign"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></div>
      <div class="psf-checks"><label><input id="psTypeBold" type="checkbox"> 粗</label><label><input id="psTypeItalic" type="checkbox"> 斜</label><label><input id="psTypeUnderline" type="checkbox"> 下划线</label></div>
      <div class="psf-field"><span>文字内容（支持换行）</span><textarea id="psTypeText" placeholder="在页面上单击落点后，在这里输入…"></textarea></div>
      <div class="psf-btns"><button type="button" class="btn sm primary" id="psTypeSubmit">${ico('check', 14)} 写入页面</button><button type="button" class="btn sm" id="psTypeCancel">退出打字</button></div>
      <div class="psf-tip">单击页面确定文字落点（蓝色光标处），选择字体 / 字号 / 颜色 / 粗细 / 方向后写入当前工作副本，可撤销。Esc 退出。</div>`;
    f.hidden = false;
    $w('#psTypeCancel')?.addEventListener('click', () => toggleTyping(false));
    $w('#psTypeSubmit')?.addEventListener('click', submitTyping);
    syncEditButtons();
    toast('打字模式：先单击页面上的落点，再在底部输入文字', 'ok', 3400);
  }
  function placeTypingMarker() {
    const surf = $w('#pageSurface'); if (!surf || !typingPos) return;
    surf.querySelectorAll('.ps-type-marker').forEach(n => n.remove());
    const m = document.createElement('div'); m.className = 'ps-type-marker'; m.style.left = (typingPos.x * 100) + '%'; m.style.top = (typingPos.y * 100) + '%'; surf.appendChild(m);
  }
  async function submitTyping() {
    const d = state.doc; if (!d) return;
    const ta = $w('#psTypeText'); const text = (ta?.value || '').trim();
    if (!text) { toast('请先输入要写入的文字', 'error'); ta?.focus(); return; }
    const pos = typingPos || { page: state.page, x: 0.08, y: 0.08 };
    const body = { page: pos.page, x: pos.x, y: pos.y, text, size: num('psTypeSize', 18) || 18, color: val('psTypeColor') || '#1d4ed8', font: val('psTypeFont') || 'song', bold: chk('psTypeBold'), italic: chk('psTypeItalic'), underline: chk('psTypeUnderline'), rotate: num('psTypeRotate', 0) || 0, align: val('psTypeAlign') || 'left' };
    try {
      const res = await withBusy('正在把文字写入当前页面…', () => api(`/api/docs/${d.id}/text/add`, { method: 'POST', body }));
      toast('文字已写入工作副本，可撤销或保存版本', 'ok', 3600);
      exitEditModes();
      acceptInfo(res.document);
    } catch (err) { fail(err); }
  }
  document.addEventListener('pointerdown', e => {
    if (!state.typingMode || state.tab !== 'read' || !state.doc) return;
    const surf = e.target.closest && e.target.closest('#pageSurface'); if (!surf) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const r = surf.getBoundingClientRect(); if (!r.width || !r.height) return;
    const x = clamp((e.clientX - r.left) / r.width, 0.005, 0.95), y = clamp((e.clientY - r.top) / r.height, 0.005, 0.92);
    typingPos = { page: state.page, x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) }; state.typingPos = typingPos;
    placeTypingMarker(); $w('#psTypeText')?.focus();
  }, true);

  // ── 标亮 ────────────────────────────────────────────────
  function toggleHighlight(force) {
    if (!state.doc) { toast('请先打开文档', 'error'); return; }
    const want = force !== undefined ? force : !state.hlMode;
    if (!want) { exitEditModes(); return; }
    if (state.tab !== 'read') switchTab('read');
    ensureCatalog();
    state.hlMode = true; state.typingMode = false; state.objMode = false; state.regionMode = false; state.editTextMode = false; state.posMode = false;
    try { window.MohRich && MohRich.syncModes && MohRich.syncModes(); } catch (_) {}
    clearSurfaceModes(); clearMarkers(); document.body.classList.add('ps-hl-mode');
    const f = ensureFloat();
    f.innerHTML = `<div class="psf-title">${ico('wand', 15)} 标亮 · 在页面上按住左键拖拽框选区域</div>
      <div class="psf-field"><span>样式</span><select id="psHlStyle"><option value="highlight">高亮底色</option><option value="underline">下划线</option><option value="strike">删除线</option></select></div>
      <div class="psf-field"><span>颜色</span><select id="psHlColor"><option value="#FFE066">明黄</option><option value="#A7F3D0">薄荷绿</option><option value="#BFDBFE">天蓝</option><option value="#FBCFE8">樱粉</option><option value="#FCA5A5">珊瑚红</option><option value="#FDBA74">橙色</option></select></div>
      <div class="psf-field"><span>不透明度 %</span><input id="psHlOpacity" type="number" min="5" max="100" value="42" style="width:72px"></div>
      <div class="psf-btns"><button type="button" class="btn sm" id="psHlExit">退出标亮</button></div>
      <div class="psf-tip">松开鼠标即写入高亮；可连续标多处，Esc 退出。</div>`;
    f.hidden = false;
    $w('#psHlExit')?.addEventListener('click', () => toggleHighlight(false));
    syncEditButtons();
    toast('标亮模式：在页面上按住左键拖出要标亮的区域', 'ok', 3400);
  }
  document.addEventListener('pointerdown', e => {
    if (!state.hlMode || state.tab !== 'read' || !state.doc || e.button !== 0) return;
    const surf = e.target.closest && e.target.closest('#pageSurface'); if (!surf) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const r = surf.getBoundingClientRect(); if (!r.width || !r.height) return;
    const x = clamp(e.clientX - r.left, 0, r.width), y = clamp(e.clientY - r.top, 0, r.height);
    const sel = document.createElement('div'); sel.className = 'ps-hl-sel'; sel.style.cssText = `left:${x}px;top:${y}px;width:0;height:0`; surf.appendChild(sel);
    hlDrag = { surf, r, x0: x, y0: y, sel };
  }, true);
  window.addEventListener('pointermove', e => {
    if (!hlDrag) return;
    const { r, x0, y0, sel } = hlDrag;
    const x = clamp(e.clientX - r.left, 0, r.width), y = clamp(e.clientY - r.top, 0, r.height);
    hlDrag.x1 = x; hlDrag.y1 = y;
    sel.style.left = Math.min(x0, x) + 'px'; sel.style.top = Math.min(y0, y) + 'px'; sel.style.width = Math.abs(x - x0) + 'px'; sel.style.height = Math.abs(y - y0) + 'px';
  }, true);
  window.addEventListener('pointerup', async () => {
    if (!hlDrag) return; const d0 = hlDrag; hlDrag = null;
    const x1 = d0.x1 === undefined ? d0.x0 : d0.x1, y1 = d0.y1 === undefined ? d0.y0 : d0.y1;
    d0.sel.remove();
    const l = Math.min(d0.x0, x1), t = Math.min(d0.y0, y1), w = Math.abs(x1 - d0.x0), h = Math.abs(y1 - d0.y0);
    if (w < 6 || h < 6) { toast('框选区域太小；请拖出更大的范围', 'error', 2400); return; }
    const rect = [l / d0.r.width, t / d0.r.height, (l + w) / d0.r.width, (t + h) / d0.r.height].map(v => Number(clamp(v, 0, 1).toFixed(5)));
    const doc = state.doc; if (!doc) return;
    try {
      const res = await withBusy('正在写入标亮…', () => api(`/api/docs/${doc.id}/highlight`, { method: 'POST', body: { page: state.page, rects: [rect], style: val('psHlStyle') || 'highlight', color: val('psHlColor') || '#FFE066', opacity: (num('psHlOpacity', 42) || 42) / 100 } }));
      acceptInfo(res.document); toast(res.message || '已添加标亮', 'ok', 2600);
      if (state.hlMode) document.body.classList.add('ps-hl-mode');
    } catch (err) { fail(err); }
  }, true);

  // ── 编辑对象 ─────────────────────────────────────────────
  function toggleObjectMode(force) {
    if (!state.doc) { toast('请先打开文档', 'error'); return; }
    const want = force !== undefined ? force : !state.objMode;
    if (!want) { exitEditModes(); return; }
    if (state.tab !== 'read') switchTab('read');
    state.objMode = true; state.typingMode = false; state.hlMode = false; state.regionMode = false; state.editTextMode = false; state.posMode = false;
    try { window.MohRich && MohRich.syncModes && MohRich.syncModes(); } catch (_) {}
    clearSurfaceModes(); clearMarkers(); document.body.classList.add('ps-obj-mode');
    const f = ensureFloat();
    f.innerHTML = `<div class="psf-title">${ico('layers', 15)} 编辑对象 · 单击页面以列出图片 / 矢量图形 / 文本块</div>
      <div class="psf-btns"><button type="button" class="btn sm" id="psObjRescan">${ico('refresh', 14)} 重新扫描本页对象</button><button type="button" class="btn sm" id="psObjExit">退出编辑对象</button></div>
      <div class="psf-tip">蓝色虚线框标出可编辑对象；点击任意对象可删除、移动、复制或替换为图片。Esc 退出。</div>`;
    f.hidden = false;
    $w('#psObjExit')?.addEventListener('click', () => toggleObjectMode(false));
    $w('#psObjRescan')?.addEventListener('click', () => scanObjects());
    syncEditButtons();
    scanObjects();
  }
  async function scanObjects() {
    const d = state.doc; if (!d || !state.objMode || state.tab !== 'read') return;
    document.querySelectorAll('.ps-object-layer').forEach(n => n.remove());
    const surf = $w('#pageSurface'); if (!surf) return;
    try {
      const res = await api(`/api/docs/${d.id}/objects?page=${state.page}`);
      objCache = res.objects || [];
      if (!state.objMode || !$w('#pageSurface')) return;
      const layer = document.createElement('div'); layer.className = 'ps-object-layer';
      objCache.forEach((o, i) => { const [x, y, w, h] = o.rect; const b = document.createElement('button'); b.type = 'button'; b.className = 'ps-obj-box'; b.dataset.objIndex = i; b.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`; b.title = o.label; b.innerHTML = `<span>${esc(o.kind_label || o.kind)} ${esc(o.label || '')}</span>`; layer.appendChild(b); });
      surf.appendChild(layer);
      if (!objCache.length) toast('本页没有检测到可编辑对象（图片 / 矢量图形 / 文本块）', 'error', 2800);
    } catch (err) { fail(err); }
  }
  function openObjectModal(index) {
    const o = objCache[index]; const d = state.doc; if (!o || !d) return;
    showModal(`${modalHead('EDIT OBJECT', '编辑页面对象', '对选中的对象区域执行操作；移动与复制会把对象重绘为高清位图后写入当前工作副本，删除只移除该区域内的对象。')}
      <div class="modal-body">
        <div class="save-doc-line">${ico('layers', 18)}<div><b>${esc(o.kind_label || o.kind)} · ${esc(o.label || '')}</b><span>第 ${state.page + 1} 页 · 区域 ${(o.rect[0] * 100).toFixed(1)}%, ${(o.rect[1] * 100).toFixed(1)}% · ${(o.rect[2] * 100).toFixed(1)}% × ${(o.rect[3] * 100).toFixed(1)}%</span></div></div>
        <div class="ps-obj-row" style="margin-top:10px"><div class="field"><label for="psObjDx">水平位移 % 页宽</label><input id="psObjDx" class="input" type="number" step="0.5" value="4"></div><div class="field"><label for="psObjDy">垂直位移 % 页高</label><input id="psObjDy" class="input" type="number" step="0.5" value="3"></div></div>
        <div class="ps-actions" style="justify-content:flex-start"><button type="button" class="btn sm" id="psObjMove">${ico('move', 14)} 移动对象</button><button type="button" class="btn sm" id="psObjCopy">${ico('copy', 14)} 复制到新位置</button><button type="button" class="btn sm danger" id="psObjDelete">${ico('trash', 14)} 删除对象</button></div>
        <div class="ps-section" style="margin-top:12px"><div class="ps-section-title">${ico('image', 15)} 替换为图片</div><div class="ps-hint">选择一张本地图片替换选中对象（保持比例居中放入原区域）。</div><div><input id="psObjImage" type="file" accept="image/*"></div><div class="ps-actions"><button type="button" class="btn sm" id="psObjReplace">${ico('image', 14)} 用所选图片替换</button></div></div>
        <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button></div>
      </div>`, 'narrow');
    const run = async (body, busy) => {
      try {
        const res = await withBusy(busy, () => api(`/api/docs/${d.id}/object`, { method: 'POST', body }));
        closeModal(); toast(res.message || '已完成', 'ok');
        acceptInfo(res.document);
        if (state.objMode) { document.body.classList.add('ps-obj-mode'); scanObjects(); }
      } catch (err) { fail(err); }
    };
    $w('#psObjDelete')?.addEventListener('click', () => run({ action: 'delete', page: state.page, rect: o.rect }, '正在删除页面对象…'));
    $w('#psObjMove')?.addEventListener('click', () => run({ action: 'move', page: state.page, rect: o.rect, dx: (num('psObjDx', 0) || 0) / 100, dy: (num('psObjDy', 0) || 0) / 100 }, '正在移动页面对象…'));
    $w('#psObjCopy')?.addEventListener('click', () => run({ action: 'copy', page: state.page, rect: o.rect, dx: (num('psObjDx', 0) || 0) / 100, dy: (num('psObjDy', 0) || 0) / 100 }, '正在复制页面对象…'));
    $w('#psObjReplace')?.addEventListener('click', async () => { const f = $w('#psObjImage')?.files?.[0]; if (!f) { toast('请先选择一张图片', 'error'); return; } try { const data = await fileToDataURL(f); await run({ action: 'replace', page: state.page, rect: o.rect, image_data: data }, '正在替换页面对象…'); } catch (err) { fail(err); } });
  }

  // ── 就地编辑文本块：点选文字对象后直接在页面上的文本框里改字 ──────────────
  const CSS_FONT = { song: '"SimSun","宋体",serif', hei: '"SimHei","黑体",sans-serif', kai: '"KaiTi","楷体",serif', fang: '"FangSong","仿宋",serif', yahei: '"Microsoft YaHei","微软雅黑",sans-serif', deng: '"DengXian","等线",sans-serif', helv: 'Helvetica,Arial,sans-serif', tiro: '"Times New Roman",serif', cour: '"Courier New",monospace' };
  function closeInlineEditor() { const el = $w('#psInlineEditor'); if (el) el.remove(); }
  function openInlineTextEditor(index) {
    const o = objCache[index]; const d = state.doc; if (!o || !d) return;
    closeInlineEditor();
    const surf = $w('#pageSurface'); if (!surf) return;
    const r = surf.getBoundingClientRect();
    const pageInfo = (d.pages && d.pages[state.page]) || { width: 595, height: 842 };
    const pxPerPt = r.width / Math.max(1, pageInfo.width);
    const width = clamp(Math.max(o.rect[2] * r.width + 24, 360), 340, Math.min(620, window.innerWidth - 24));
    const left = clamp(r.left + o.rect[0] * r.width, 12, Math.max(12, window.innerWidth - width - 12));
    const top = clamp(r.top + o.rect[1] * r.height, 64, Math.max(64, window.innerHeight - 260));
    const box = document.createElement('div');
    box.id = 'psInlineEditor'; box.className = 'ps-inline-editor';
    box.style.cssText = `left:${left}px;top:${top}px;width:${width}px`;
    box.innerHTML = `<div class="psie-title">${ico('edit', 14)} 就地编辑文本块<span class="psie-hint">第 ${state.page + 1} 页 · 修改后点「应用修改」写入工作副本</span><button type="button" class="psie-x" id="psIeClose" title="关闭" aria-label="关闭">${ico('close', 12)}</button></div>
      <div class="psie-bar">
        <select id="psIeFont" title="字体">${optHtml(cat('fonts'), 'song')}</select>
        <input id="psIeSize" type="number" min="5" max="200" step="0.5" value="${Number(o.size || 12).toFixed(1)}" title="字号 pt">
        <input id="psIeColor" type="color" value="${escA(/^#[0-9a-fA-F]{6}$/.test(o.color || '') ? o.color : '#1f2937')}" title="文字颜色">
        <label><input id="psIeBold" type="checkbox" ${o.bold ? 'checked' : ''}>粗</label>
        <label><input id="psIeItalic" type="checkbox">斜</label>
        <label><input id="psIeUnderline" type="checkbox">下划线</label>
        <select id="psIeAlign" title="对齐"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option><option value="justify">两端对齐</option></select>
        <select id="psIeRotate" title="方向"><option value="0">横排 0°</option><option value="90">竖排 90°</option><option value="180">倒转 180°</option><option value="270">竖排 270°</option></select>
      </div>
      <textarea id="psIeText" spellcheck="false" placeholder="输入要替换成的文字；清空后应用即删除该文本块"></textarea>
      <div class="psie-actions">
        <button type="button" class="btn sm" id="psIeMore">${ico('layers', 13)} 更多对象操作</button>
        <span style="flex:1"></span>
        <button type="button" class="btn sm" id="psIeCancel">取消</button>
        <button type="button" class="btn sm primary" id="psIeApply">${ico('check', 13)} 应用修改</button>
      </div>`;
    document.body.appendChild(box);
    const ta = $w('#psIeText');
    ta.value = o.text || '';
    const estPx = Math.max(13, Math.min(30, Math.round((Number(o.size) || 12) * pxPerPt)));
    ta.style.fontSize = estPx + 'px';
    const syncFont = () => {
      const fam = val('psIeFont') || 'song';
      ta.style.fontFamily = CSS_FONT[fam] || CSS_FONT.song;
      ta.style.fontWeight = chk('psIeBold') ? '700' : '400';
      ta.style.fontStyle = chk('psIeItalic') ? 'italic' : 'normal';
      ta.style.textDecoration = chk('psIeUnderline') ? 'underline' : 'none';
      const al = val('psIeAlign') || 'left';
      ta.style.textAlign = al === 'justify' ? 'justify' : al;
    };
    box.addEventListener('change', e => { if (e.target && ['psIeFont', 'psIeBold', 'psIeItalic', 'psIeUnderline', 'psIeAlign'].includes(e.target.id)) syncFont(); });
    // 防止编辑器里的点击 / 输入被页面的对象选择或全局快捷键误处理
    ['pointerdown', 'mousedown', 'click', 'dblclick', 'keydown', 'keyup'].forEach(evt => box.addEventListener(evt, e => e.stopPropagation()));
    syncFont();
    const close = () => { closeInlineEditor(); if (state.objMode) setTimeout(() => { if (state.objMode) scanObjects(); }, 30); };
    $w('#psIeClose')?.addEventListener('click', close);
    $w('#psIeCancel')?.addEventListener('click', () => { close(); toast('已取消文本块编辑', 'ok', 1800); });
    $w('#psIeMore')?.addEventListener('click', () => { closeInlineEditor(); openObjectModal(index); });
    $w('#psIeApply')?.addEventListener('click', async () => {
      const text = (($w('#psIeText')?.value) || '').replace(/\r/g, '');
      const body = {
        action: 'edit_text', page: state.page, rect: o.rect, text,
        font: val('psIeFont') || 'song', size: Number(val('psIeSize')) || o.size || 12,
        color: val('psIeColor') || '#1f2937', bold: chk('psIeBold'), italic: chk('psIeItalic'),
        underline: chk('psIeUnderline'), align: val('psIeAlign') || 'left', rotate: Number(val('psIeRotate')) || 0
      };
      try {
        const res = await withBusy(text.trim() ? '正在写入新的文本块内容…' : '正在删除该文本块…', () => api(`/api/docs/${d.id}/object`, { method: 'POST', body }));
        closeInlineEditor(); toast(res.message || '文本块已更新', 'ok', 3800);
        acceptInfo(res.document);
        if (state.objMode) { document.body.classList.add('ps-obj-mode'); setTimeout(() => { if (state.objMode) scanObjects(); }, 60); }
      } catch (err) { fail(err); }
    });
    ta.focus();
  }
  document.addEventListener('click', e => {
    if (!state.objMode) return;
    const box = e.target.closest && e.target.closest('.ps-obj-box'); if (!box) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const idx = Number(box.dataset.objIndex);
    const o = objCache[idx];
    if (o && o.kind === 'text' && typeof o.text === 'string') openInlineTextEditor(idx);
    else openObjectModal(idx);
  }, true);
  document.addEventListener('pointerdown', e => {
    if (!state.objMode || !state.doc || state.tab !== 'read') return;
    if (e.target.closest && e.target.closest('.ps-obj-box')) return;
    const surf = e.target.closest && e.target.closest('#pageSurface'); if (!surf) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    scanObjects();
  }, true);

  // ── 事件入口 ─────────────────────────────────────────────
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-action]'); if (!t) return;
    const act = t.dataset.action;
    if (act === 'page-setup-open') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); open(t.dataset.section || 'numbers'); }
    else if (act === 'type-text-start') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); toggleTyping(); }
    else if (act === 'highlight-start') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); toggleHighlight(); }
    else if (act === 'object-edit-start') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); toggleObjectMode(); }
    else if (act === 'insert-files-start') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); open('insert'); }
  }, true);
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if ($w('#psInlineEditor')) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); closeInlineEditor(); return; }
    if (state.typingMode || state.hlMode || state.objMode) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); exitEditModes(); }
  }, true);

  // ── 与主渲染器协作 ───────────────────────────────────────
  const prevRenderAll = window.renderAll;
  window.renderAll = function () {
    const r = prevRenderAll.apply(this, arguments);
    if (!['read', 'pages'].includes(state.tab)) { if (state.typingMode || state.hlMode || state.objMode) exitEditModes(); }
    syncEditButtons();
    if (state.tab === 'read' && state.doc) {
      if (state.typingMode) document.body.classList.add('ps-type-mode');
      if (state.hlMode) document.body.classList.add('ps-hl-mode');
      if (state.objMode) document.body.classList.add('ps-obj-mode');
      if (state.typingMode && typingPos && typingPos.page === state.page) placeTypingMarker();
      if (state.objMode) setTimeout(() => { if (state.objMode && state.tab === 'read') scanObjects(); }, 40);
    }
    return r;
  };
  const prevSwitchTab = window.switchTab;
  window.switchTab = function (tab) {
    if (tab !== 'read' && (state.typingMode || state.hlMode || state.objMode)) exitEditModes();
    return prevSwitchTab.apply(this, arguments);
  };

  window.MohPageSetup = {
    open, toggleTyping, toggleHighlight, toggleObjectMode, exitEditModes,
    refreshCatalog: async () => { catalog = null; return ensureCatalog(); }
  };
})();
