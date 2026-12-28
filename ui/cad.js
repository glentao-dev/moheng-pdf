/* 墨衡 PDF 6.1 · CAD 编辑模块（DXF/DWG → 本地 Canvas 编辑 → 导出 / 批量出图） */
(() => {
  'use strict';
  const $c = s => document.querySelector(s);
  const escC = s => esc(String(s ?? ''));
  const TOOLS = [
    ['select', '选择', 'select'], ['line', '直线', 'line'], ['polyline', '多段线', 'polyline'], ['rect', '矩形', 'rect'],
    ['circle', '圆', 'circle'], ['arc', '圆弧', 'arc'], ['text', '文字', 'text'], ['wall', '墙体', 'wall'], ['door', '门', 'door'],
    ['window', '窗', 'window'], ['column', '柱子', 'column'], ['dimension', '标注', 'dimension'],
  ];
  const TOOL_HINT = {
    select: '单击选择 · Shift 多选 · 拖动移动 · 右键/中键平移 · 滚轮缩放',
    line: '单击起点，再单击终点', polyline: '连续单击添加折点；双击或 Enter 完成',
    rect: '单击第一个角点，再单击对角点', circle: '单击圆心，再单击确定半径', arc: '依次单击圆心、起点、终点',
    text: '在右侧设置文字内容与字高，然后在画布单击放置', wall: '单击墙体起点与终点（宽度在右侧设置）',
    door: '先单击门铰点，再单击门扇另一端', window: '单击窗洞起点与终点', column: '在右侧设置柱截面，在画布单击放置',
    dimension: '依次单击标注起点、终点、尺寸线位置',
  };
  const C = {
    built: false, loading: false, catalog: null, docs: [], doc: null, scene: null, selected: new Set(),
    activeLayer: '0', tool: 'select', cursor: { sx: 0, sy: 0, wx: 0, wy: 0 }, view: { scale: 1, ox: 0, oy: 0 },
    size: { w: 0, h: 0, dpr: 1 }, fitPending: true, draft: [], click: null, pan: null, drag: null,
    grid: true, status: '', busy: false,
    opts: { wallWidth: 200, wallHeight: 2800, doorThickness: 40, doorSwing: 90, windowThickness: 200, columnWidth: 400, columnDepth: 400,
      columnShape: 'rect', textContent: '文字标注', textHeight: 180, polyClosed: false, arcStart: 0, arcEnd: 90 },
    toolbox: { catalog: null, group: '', active: '', search: '', values: {}, result: null, error: '', loading: false },
    model3d: { data: null, yaw: 35, pitch: 26, zoom: 1, dragging: null, wall_height: 3000, roof: 'auto', slab: 'auto', error: '', loading: false },
    measure: { points: [], img: null, natural: [800, 450], view: null, known: 4000, height: 2800, result: null, error: '' },
    cli: { takeoff: null, compare: null, error: '', other: '' },
    batch: { opts: null, inputs: [], labels: {}, outDir: '', paper: 'A3', orientation: 'auto', margin: 8, colored: true, layouts: 'model', merge: true, result: null, error: '' },
  };

  /* ───────────── data loading ───────────── */
  async function loadMeta(force = false) {
    if (C.loading) return;
    C.loading = true; paintDocs();
    try {
      const [cat, docs] = await Promise.all([api('/api/cad/catalog'), api('/api/cad/docs')]);
      C.catalog = cat; C.docs = docs.docs || [];
    } catch (err) { C.status = err.message || String(err); }
    finally { C.loading = false; paintDocs(); paintLayers(); }
  }
  function applyScene(scene, opts = {}) {
    if (!scene || !scene.document) return;
    const changed = !C.scene || C.scene.document.id !== scene.document.id;
    const keep = new Set((opts.select || (changed ? [] : Array.from(C.selected))).filter(id => scene.entities.some(e => e.id === id)));
    C.scene = scene; C.doc = scene.document; C.selected = keep;
    if (changed || opts.fit) C.fitPending = true;
    if (!scene.layers.some(l => l.name === C.activeLayer)) C.activeLayer = (scene.layers.find(l => l.name !== '0') || scene.layers[0] || { name: '0' }).name;
    C.draft = []; C.drag = null; C.click = null;
    const idx = C.docs.findIndex(d => d.id === scene.document.id);
    if (idx >= 0) C.docs.splice(idx, 1, scene.document); else C.docs.unshift(scene.document);
    paintAll();
  }
  async function openCadPath(path, title) {
    try {
      const res = await withBusy('正在解析 CAD 图纸…', () => api('/api/cad/open', { method: 'POST', body: { path, title: title || null } }));
      applyScene(res.document, { fit: true }); toast(`已打开图纸：${res.document.document.title}`, 'ok', 3000);
    } catch (err) { fail(err); }
  }
  async function uploadCadFiles(files, forBatch = false) {
    const list = Array.from(files || []).filter(f => /\.(dxf|dwg)$/i.test(f.name || '') && f.size > 0);
    if (!list.length) { toast('请选择 DXF 或 DWG 图纸', 'error'); return; }
    const uploaded = [], uploadedNames = [];
    try {
      await withBusy(`正在读取 ${list.length} 个本地图纸…`, async () => {
        for (const f of list) {
          const up = await api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f });
          uploaded.push(up.path); uploadedNames.push(f.name);
        }
      });
    } catch (err) { fail(err); return; }
    if (forBatch) { C.batch.labels = C.batch.labels || {}; uploaded.forEach((p, i) => { C.batch.labels[p] = uploadedNames[i] || p; }); C.batch.inputs = Array.from(new Set([...C.batch.inputs, ...uploaded])); paintBatch(); return; }
    if (uploaded[0]) await openCadPath(uploaded[0], list[0].name);
  }
  async function handleVisionFile(kind, file) {
    if (!file || !file.size) return;
    const isVideo = kind === 'video';
    try {
      const res = await withBusy(isVideo ? '正在提取视频关键帧并矢量化为 CAD 线段…' : '正在识别照片轮廓并生成 CAD 线条…', async () => {
        const up = await api(`/api/uploads?name=${encodeURIComponent(file.name || (isVideo ? 'clip.mp4' : 'photo.png'))}`, { method: 'POST', raw: file });
        const options = isVideo ? { max_frames: 6, min_line_length: 35, threshold: 50, canny1: 55, canny2: 160, max_line_gap: 10, mm_per_px: 10, massing: true } : { min_line_length: 35, threshold: 50, canny1: 55, canny2: 160, max_line_gap: 10, mm_per_px: 10, massing: true };
        return api(`/api/cad/vision/${kind}`, { method: 'POST', body: { path: up.path, options } });
      });
      applyScene(res.document, { fit: true });
      const t = res.trace || {};
      C.status = isVideo ? `视频描图：${(t.frames || []).length} 个关键帧` : `照片描图：${t.lines || 0} 条线段`;
      toast(isVideo ? `视频已生成 ${(t.frames || []).length} 个关键帧图层，可点击「3D 预览」查看体量` : `照片已转为 ${t.lines || 0} 条 CAD 线段并生成建筑基底框，可点击「3D 预览」`, 'ok', 5600);
    } catch (err) { fail(err); }
  }

  /* ───────────── shell ───────────── */
  function build() {
    const el = $c('#view-cad'); if (!el) return;
    const toolButtons = TOOLS.map(([id, label, icon]) => `<button type="button" class="cad-tool" data-cad-tool="${id}" title="${escC(label)}">${ico(icon, 15)}<span>${escC(label)}</span></button>`).join('');
    el.innerHTML = `<div class="cad-shell">
      <div class="cad-toolbar">
        <div class="cad-tb-group"><button type="button" class="cad-tb primary" data-cad-act="new">${ico('new', 15)}<span>新建图纸</span></button><button type="button" class="cad-tb" data-cad-act="open">${ico('folder', 15)}<span>打开 DXF / DWG</span></button><button type="button" class="cad-tb" data-cad-act="save-dxf">${ico('save', 15)}<span>保存 DXF</span></button><button type="button" class="cad-tb" data-cad-act="save-dwg">${ico('export', 15)}<span>导出 DWG</span></button><button type="button" class="cad-tb" data-cad-act="export-pdf">${ico('file', 15)}<span>导出 PDF</span></button></div>
        <div class="cad-tb-sep"></div>
        <div class="cad-tb-group cad-tools">${toolButtons}</div>
        <div class="cad-tb-sep"></div>
        <div class="cad-tb-group"><button type="button" class="cad-tb" data-cad-act="undo" title="撤销 Ctrl+Z">${ico('undo', 15)}</button><button type="button" class="cad-tb" data-cad-act="redo" title="重做 Ctrl+Y">${ico('redo', 15) || ico('refresh', 15)}</button><button type="button" class="cad-tb" data-cad-act="fit" title="适应窗口">${ico('fit', 15)}</button><button type="button" class="cad-tb" data-cad-act="grid" title="栅格开关">${ico('layers', 15)}</button></div>
        <div class="cad-tb-group"><button type="button" class="cad-tb accent" data-cad-act="toolbox">${ico('spark', 15)}<span>建筑工具箱</span></button><button type="button" class="cad-tb accent" data-cad-act="office">${ico('file', 15)}<span>清单与设计说明</span></button><button type="button" class="cad-tb accent" data-cad-act="model3d">${ico('layers', 15)}<span>3D 预览</span></button><button type="button" class="cad-tb" data-cad-act="vision-photo">${ico('image', 15)}<span>照片描图</span></button><button type="button" class="cad-tb" data-cad-act="vision-video">${ico('image', 15)}<span>视频描图</span></button><button type="button" class="cad-tb" data-cad-act="measure">${ico('path', 15)}<span>现场测量</span></button><button type="button" class="cad-tb teal" data-cad-act="jz">${ico('scan', 15)}<span>建筑 CLI</span></button><button type="button" class="cad-tb" data-cad-act="batch">${ico('print', 15)}<span>批量出图 / 打印</span></button></div>
      </div>
      <div class="cad-main">
        <aside class="cad-side cad-left">
          <section class="cad-card"><div class="cad-card-head"><h3>图档</h3><button type="button" class="cad-mini" id="cadRefreshDocs" title="刷新图纸列表">${ico('refresh', 13)}</button></div><div id="cadDocs" class="cad-doc-list"></div></section>
          <section class="cad-card cad-layer-card"><div class="cad-card-head"><h3>图层</h3><button type="button" class="cad-mini" id="cadLayerAdd" title="新建图层">${ico('plus', 13)}</button></div><div id="cadLayers" class="cad-layer-list"></div><div class="cad-layer-note">单击图层设为当前绘图层；圆点控制显示/隐藏，桶形按钮删除图层并迁移实体到 0 层。</div></section>
          <section class="cad-card cad-stats-card"><div class="cad-card-head"><h3>图纸统计</h3></div><div id="cadStats" class="cad-stats"></div></section>
        </aside>
        <section class="cad-stage" id="cadStage">
          <canvas id="cadCanvas"></canvas>
          <div class="cad-empty" id="cadEmpty"><div class="cad-empty-art">${ico('edit', 38)}</div><h2>CAD 图纸台</h2><p>打开 DXF / DWG，或新建一张图纸。图层、实体、墙门窗柱、标注都可以在画布上直接编辑，并一键批量出图。</p><div class="cad-empty-actions"><button type="button" class="btn primary" data-cad-act="new">${ico('new', 16)} 新建图纸</button><button type="button" class="btn" data-cad-act="open">${ico('folder', 16)} 打开 DXF / DWG</button><button type="button" class="btn teal" data-cad-act="batch">${ico('print', 16)} 批量出图</button></div></div>
          <div class="cad-hud" id="cadHud"></div>
          <div class="cad-axis-tag">Y↑</div>
        </section>
        <aside class="cad-side cad-right" id="cadRight"></aside>
      </div>
      <input type="file" id="cadFileInput" accept=".dxf,.dwg" hidden>
      <input type="file" id="cadPhotoInput" accept="image/*" hidden>
      <input type="file" id="cadVideoInput" accept="video/*" hidden>
    </div>`;
    bindShell(el);
    C.built = true;
  }
  function bindShell(el) {
    el.addEventListener('click', onShellClick);
    el.addEventListener('input', onShellInput);
    el.addEventListener('change', onShellChange);
    const cv = $c('#cadCanvas');
    if (cv) {
      cv.addEventListener('pointerdown', onCanvasDown);
      cv.addEventListener('pointermove', onCanvasMove);
      cv.addEventListener('pointerup', onCanvasUp);
      cv.addEventListener('pointercancel', onCanvasUp);
      cv.addEventListener('pointerleave', () => { if (!C.pan && !C.drag) { C.cursor = { ...C.cursor, sx: -1, sy: -1 }; } });
      cv.addEventListener('dblclick', onCanvasDblClick);
      cv.addEventListener('wheel', onCanvasWheel, { passive: false });
      cv.addEventListener('contextmenu', e => e.preventDefault());
    }
    const fileInput = $c('#cadFileInput');
    if (fileInput) fileInput.addEventListener('change', e => { const files = e.target.files; e.target.value = ''; uploadCadFiles(files, false); });
    const photoInput = $c('#cadPhotoInput');
    if (photoInput) photoInput.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) handleVisionFile('image', f); });
    const videoInput = $c('#cadVideoInput');
    if (videoInput) videoInput.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) handleVisionFile('video', f); });
    window.addEventListener('resize', () => { if (state.tab === 'cad') { resizeCanvas(); draw(); } });
  }

  /* ───────────── painting ───────────── */
  function paintAll() {
    if (state.tab !== 'cad') return;
    resizeCanvas();
    paintToolbar(); paintDocs(); paintLayers(); paintRight(); paintStats(); paintEmpty(); paintHud();
    if (C.fitPending && C.size.w > 10 && C.scene) { fitView(); C.fitPending = false; }
    draw();
  }
  function paintToolbar() {
    document.querySelectorAll('#view-cad [data-cad-tool]').forEach(b => b.classList.toggle('active', b.dataset.cadTool === C.tool));
    const undo = $c('#view-cad [data-cad-act="undo"]'), redo = $c('#view-cad [data-cad-act="redo"]');
    if (undo) undo.disabled = !C.doc || !(C.doc.undo_depth > 0);
    if (redo) redo.disabled = !C.doc || !(C.doc.redo_depth > 0);
    const grid = $c('#view-cad [data-cad-act="grid"]'); if (grid) grid.classList.toggle('active', C.grid);
  }
  function paintDocs() {
    const box = $c('#cadDocs'); if (!box) return;
    if (C.loading && !C.docs.length) { box.innerHTML = `<div class="cad-muted"><span class="spinner"></span> 读取图纸…</div>`; return; }
    if (!C.docs.length) { box.innerHTML = `<div class="cad-muted">还没有 CAD 图纸。新建一张或打开 DXF / DWG。</div>`; return; }
    box.innerHTML = C.docs.slice(0, 16).map(d => `<button type="button" class="cad-doc-item ${C.doc && C.doc.id === d.id ? 'active' : ''}" data-cad-open="${d.id}"><span class="cad-doc-ico">${ico(d.source_format === 'dwg' ? 'layers' : 'file', 14)}</span><div><b title="${escC(d.title)}">${escC(d.title)}</b><small>v${d.revision} · ${d.source_format.toUpperCase()} · 撤销 ${d.undo_depth || 0}</small></div></button>`).join('');
  }
  function paintLayers() {
    const box = $c('#cadLayers'); if (!box) return;
    if (!C.scene) { box.innerHTML = `<div class="cad-muted">打开图纸后显示图层。</div>`; return; }
    box.innerHTML = C.scene.layers.map(l => `<div class="cad-layer-row ${C.activeLayer === l.name ? 'active' : ''} ${l.visible ? '' : 'is-hidden'}" data-cad-layer="${escC(l.name)}"><button type="button" class="cad-layer-eye" data-cad-layer-eye="${escC(l.name)}" title="${l.visible ? '隐藏图层' : '显示图层'}">${l.visible ? '◉' : '○'}</button><span class="cad-swatch" style="background:${escC(l.color)}"></span><span class="cad-layer-name" title="${escC(l.name)}">${escC(l.name)}${l.locked ? ' · 锁' : ''}</span><button type="button" class="cad-layer-del" data-cad-layer-del="${escC(l.name)}" title="删除图层">${ico('trash', 12)}</button></div>`).join('');
  }
  function paintStats() {
    const box = $c('#cadStats'); if (!box) return;
    if (!C.scene) { box.innerHTML = ''; return; }
    const counts = Object.entries(C.scene.counts || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `<span><b>${n}</b> ${escC(k)}</span>`).join('');
    box.innerHTML = `<div class="cad-stat-main"><b>${C.scene.entity_total}</b><span>个实体 · ${C.scene.layers.length} 图层</span></div><div class="cad-stat-grid">${counts || '<span>空白模型空间</span>'}</div><small>单位代码 ${escC(C.scene.units)} · 版本 r${escC(C.doc.revision)} · ${escC(C.doc.last_action || '')}</small>`;
  }
  function paintEmpty() { const box = $c('#cadEmpty'); if (box) box.hidden = !!C.scene; }
  function paintHud() {
    const box = $c('#cadHud'); if (!box) return;
    const pos = C.scene ? `${C.cursor.wx.toFixed(2)}, ${C.cursor.wy.toFixed(2)}` : '';
    box.innerHTML = `<span class="cad-hud-tool">${escC(C.tool === 'select' ? '选择' : (TOOLS.find(t => t[0] === C.tool) || [])[1] || C.tool)}</span><span>${escC(C.scene ? pos : '')}</span><span class="cad-hud-hint">${escC(TOOL_HINT[C.tool] || '')}</span>${C.status ? `<span class="cad-hud-status">${escC(C.status)}</span>` : ''}`;
  }
  function paintRight() {
    const box = $c('#cadRight'); if (!box) return;
    if (!C.scene) { box.innerHTML = `<div class="cad-card"><div class="cad-card-head"><h3>属性</h3></div><div class="cad-muted">打开图纸后可编辑实体与图层。</div></div>`; return; }
    let html = '';
    if (C.tool !== 'select') html += renderToolOptions();
    const sel = C.scene.entities.filter(e => C.selected.has(e.id));
    if (sel.length === 1) html += renderEntityProps(sel[0]);
    else if (sel.length > 1) html += `<div class="cad-card"><div class="cad-card-head"><h3>选区</h3><span class="cad-badge">${sel.length}</span></div><div class="cad-props">已选 ${sel.length} 个实体。可使用下方变换，或按 Delete 删除。</div></div>`;
    else if (C.tool === 'select') html += `<div class="cad-card"><div class="cad-card-head"><h3>属性</h3></div><div class="cad-muted">单击画布中的实体进行选择；在左侧选择当前绘图层后可直接绘图。</div></div>`;
    if (sel.length) html += renderTransformCard(sel);
    box.innerHTML = html;
  }
  function renderToolOptions() {
    const o = C.opts, t = C.tool;
    let fields = '';
    if (t === 'wall') fields = `<label class="cad-field"><span>墙厚（mm）</span><input class="input" type="number" min="1" step="10" data-cad-opt="wallWidth" value="${Number(o.wallWidth) || 200}"></label>`;
    else if (t === 'door') fields = `<label class="cad-field"><span>门扇厚</span><input class="input" type="number" min="1" data-cad-opt="doorThickness" value="${Number(o.doorThickness) || 40}"></label><label class="cad-field"><span>开启角度 °</span><input class="input" type="number" min="1" max="180" data-cad-opt="doorSwing" value="${Number(o.doorSwing) || 90}"></label>`;
    else if (t === 'window') fields = `<label class="cad-field"><span>窗厚 / 墙厚</span><input class="input" type="number" min="1" data-cad-opt="windowThickness" value="${Number(o.windowThickness) || 200}"></label>`;
    else if (t === 'column') fields = `<div class="cad-grid2"><label class="cad-field"><span>宽</span><input class="input" type="number" min="1" data-cad-opt="columnWidth" value="${Number(o.columnWidth) || 400}"></label><label class="cad-field"><span>深</span><input class="input" type="number" min="1" data-cad-opt="columnDepth" value="${Number(o.columnDepth) || 400}"></label></div><label class="cad-field"><span>截面</span><select class="input" data-cad-opt="columnShape"><option value="rect" ${o.columnShape === 'rect' ? 'selected' : ''}>矩形</option><option value="round" ${o.columnShape === 'round' ? 'selected' : ''}>圆形</option></select></label>`;
    else if (t === 'text') fields = `<label class="cad-field"><span>文字内容</span><textarea class="input" rows="2" data-cad-opt="textContent">${escC(o.textContent)}</textarea></label><label class="cad-field"><span>字高（图纸单位）</span><input class="input" type="number" min="0.1" step="10" data-cad-opt="textHeight" value="${Number(o.textHeight) || 180}"></label>`;
    else if (t === 'polyline') fields = `<label class="cad-check"><input type="checkbox" data-cad-opt="polyClosed" ${o.polyClosed ? 'checked' : ''}><span>闭合多段线</span></label>`;
    return `<div class="cad-card"><div class="cad-card-head"><h3>${escC((TOOLS.find(x => x[0] === t) || [])[1] || t)} · 工具选项</h3></div><div class="cad-props">${fields || `<div class="cad-muted">${escC(TOOL_HINT[t] || '')}</div>`}${fields ? `<div class="cad-hint">${escC(TOOL_HINT[t] || '')}</div>` : ''}</div></div>`;
  }
  function renderEntityProps(e) {
    const p = e.props || {};
    let geo = '';
    if (e.type === 'LINE') geo = `<div class="cad-grid4"><label class="cad-field"><span>X1</span><input id="cadPx1" class="input" type="number" step="any" value="${p.start?.[0] ?? 0}"></label><label class="cad-field"><span>Y1</span><input id="cadPy1" class="input" type="number" step="any" value="${p.start?.[1] ?? 0}"></label><label class="cad-field"><span>X2</span><input id="cadPx2" class="input" type="number" step="any" value="${p.end?.[0] ?? 0}"></label><label class="cad-field"><span>Y2</span><input id="cadPy2" class="input" type="number" step="any" value="${p.end?.[1] ?? 0}"></label></div>`;
    else if (e.type === 'CIRCLE') geo = `<div class="cad-grid3"><label class="cad-field"><span>圆心 X</span><input id="cadPcx" class="input" type="number" step="any" value="${p.center?.[0] ?? 0}"></label><label class="cad-field"><span>圆心 Y</span><input id="cadPcy" class="input" type="number" step="any" value="${p.center?.[1] ?? 0}"></label><label class="cad-field"><span>半径</span><input id="cadPr" class="input" type="number" min="0.0001" step="any" value="${p.radius ?? 1}"></label></div>`;
    else if (e.type === 'ARC') geo = `<div class="cad-grid3"><label class="cad-field"><span>圆心 X</span><input id="cadPcx" class="input" type="number" step="any" value="${p.center?.[0] ?? 0}"></label><label class="cad-field"><span>圆心 Y</span><input id="cadPcy" class="input" type="number" step="any" value="${p.center?.[1] ?? 0}"></label><label class="cad-field"><span>半径</span><input id="cadPr" class="input" type="number" min="0.0001" step="any" value="${p.radius ?? 1}"></label></div><div class="cad-grid2"><label class="cad-field"><span>起始角 °</span><input id="cadPa1" class="input" type="number" step="any" value="${p.start_angle ?? 0}"></label><label class="cad-field"><span>终止角 °</span><input id="cadPa2" class="input" type="number" step="any" value="${p.end_angle ?? 90}"></label></div>`;
    else if (e.type === 'LWPOLYLINE') geo = `<label class="cad-field"><span>顶点（每行 x,y）</span><textarea id="cadPpoints" class="input mono" rows="4">${escC((p.points || []).map(q => q.join(',')).join('\n'))}</textarea></label><label class="cad-check"><input type="checkbox" id="cadPclosed" ${p.closed ? 'checked' : ''}><span>闭合</span></label>`;
    else if (e.type === 'TEXT' || e.type === 'MTEXT') geo = `<label class="cad-field"><span>文字内容</span><textarea id="cadPtext" class="input" rows="2">${escC(p.text || '')}</textarea></label><div class="cad-grid4"><label class="cad-field"><span>X</span><input id="cadPix" class="input" type="number" step="any" value="${p.insert?.[0] ?? 0}"></label><label class="cad-field"><span>Y</span><input id="cadPiy" class="input" type="number" step="any" value="${p.insert?.[1] ?? 0}"></label><label class="cad-field"><span>字高</span><input id="cadPh" class="input" type="number" min="0.01" step="any" value="${p.height ?? 2.5}"></label><label class="cad-field"><span>旋转 °</span><input id="cadProt" class="input" type="number" step="any" value="${p.rotation ?? 0}"></label></div>`;
    else geo = `<div class="cad-hint">该实体类型（${escC(e.type)}）可修改图层、颜色、线型并使用下方变换；其内部几何由块/标注定义保留。</div>`;
    const layerOpts = C.scene.layers.map(l => `<option value="${escC(l.name)}" ${l.name === e.layer ? 'selected' : ''}>${escC(l.name)}${l.visible ? '' : '（隐藏）'}</option>`).join('');
    return `<div class="cad-card"><div class="cad-card-head"><h3>${escC(e.type)} · 属性</h3><span class="cad-handle">#${escC(e.id)}</span></div><div class="cad-props">
      <label class="cad-field"><span>图层</span><select id="cadPropLayer" class="input">${layerOpts}</select></label>
      <label class="cad-field"><span>颜色（BYLAYER 使用图层色）</span><div class="cad-color-row"><input id="cadPropColor" type="color" value="${escC(e.color || '#222222')}"><button type="button" class="btn xs" id="cadPropColorReset">跟随图层</button></div></label>
      ${geo}
      <button type="button" class="btn primary sm cad-wide" id="cadPropApply">${ico('check', 14)} 应用属性修改</button>
    </div></div>`;
  }
  function renderTransformCard(sel) {
    return `<div class="cad-card"><div class="cad-card-head"><h3>变换与复制</h3><span class="cad-badge">${sel.length}</span></div><div class="cad-props cad-transform">
      <div class="cad-grid2"><label class="cad-field"><span>水平位移 Δx</span><input id="cadXfDx" class="input" type="number" step="any" value="0"></label><label class="cad-field"><span>垂直位移 Δy</span><input id="cadXfDy" class="input" type="number" step="any" value="0"></label></div>
      <div class="cad-btn-row"><button type="button" class="btn sm" data-cad-xf="move">${ico('move', 13)} 移动</button><button type="button" class="btn sm" data-cad-xf="copy">${ico('copy', 13)} 复制</button></div>
      <div class="cad-grid3"><label class="cad-field"><span>旋转 °</span><input id="cadXfAngle" class="input" type="number" step="any" value="90"></label><label class="cad-field"><span>缩放比例</span><input id="cadXfFactor" class="input" type="number" step="any" value="2" min="0.0001"></label><button type="button" class="btn sm cad-align-end" data-cad-xf="rotate">旋转</button></div>
      <div class="cad-btn-row"><button type="button" class="btn sm" data-cad-xf="scale">按比例缩放</button><button type="button" class="btn sm" data-cad-xf="mirror-v">左右镜像</button><button type="button" class="btn sm" data-cad-xf="mirror-h">上下镜像</button></div>
      <div class="cad-btn-row"><button type="button" class="btn sm danger" data-cad-xf="delete">${ico('trash', 13)} 删除选中（${sel.length}）</button></div>
    </div></div>`;
  }

  /* ───────────── canvas drawing ───────────── */
  function resizeCanvas() {
    const cv = $c('#cadCanvas'); if (!cv) return;
    const r = cv.parentElement.getBoundingClientRect(); if (r.width < 10 || r.height < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round(r.width * dpr)), ph = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    C.size = { w: r.width, h: r.height, dpr };
  }
  function fitView() {
    if (!C.scene) return;
    const e = C.scene.extents || [-500, -350, 500, 350];
    const w = Math.max(100, C.size.w), h = Math.max(100, C.size.h), pad = 46;
    const ww = Math.max(1e-6, e[2] - e[0]), wh = Math.max(1e-6, e[3] - e[1]);
    C.view.scale = Math.max(1e-7, Math.min((w - pad * 2) / ww, (h - pad * 2) / wh));
    C.view.ox = (w - ww * C.view.scale) / 2 - e[0] * C.view.scale;
    C.view.oy = (h - wh * C.view.scale) / 2 + e[3] * C.view.scale;
  }
  function w2s(x, y) { return { x: x * C.view.scale + C.view.ox, y: C.view.oy - y * C.view.scale }; }
  function s2w(sx, sy) { return { x: (sx - C.view.ox) / C.view.scale, y: (C.view.oy - sy) / C.view.scale }; }
  function drawPrim(ctx, p, opts = {}) {
    const color = opts.color || p.color || '#222222';
    const width = opts.width || 1.25;
    ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.setLineDash(p.dashed && !opts.color ? [7, 4] : []);
    const shift = opts.delta || { x: 0, y: 0 };
    const P = (x, y) => { const q = w2s(x, y); return [q.x + shift.x, q.y + shift.y]; };
    const k = p.kind;
    if (k === 'line') { const a = P(p.x1, p.y1), b = P(p.x2, p.y2); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    else if (k === 'polyline') {
      const pts = p.points || []; if (pts.length < 2) { ctx.restore(); return; }
      ctx.beginPath(); const a = P(pts[0][0], pts[0][1]); ctx.moveTo(a[0], a[1]);
      for (let i = 1; i < pts.length; i++) { const b = P(pts[i][0], pts[i][1]); ctx.lineTo(b[0], b[1]); }
      if (p.closed) ctx.closePath(); ctx.stroke();
    } else if (k === 'circle') {
      const q = w2s(p.cx, p.cy), r = Math.max(0.5, p.r * C.view.scale); ctx.beginPath(); ctx.arc(q.x + shift.x, q.y + shift.y, r, 0, Math.PI * 2); ctx.stroke();
    } else if (k === 'arc') {
      const a0 = Number(p.start || 0), a1raw = Number(p.end || 0); let a1 = a1raw; if (a1 <= a0) a1 += 360;
      const steps = Math.max(12, Math.min(96, Math.ceil((a1 - a0) / 4)));
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) { const a = (a0 + (a1 - a0) * i / steps) * Math.PI / 180; const q = P(p.cx + p.r * Math.cos(a), p.cy + p.r * Math.sin(a)); if (!i) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); }
      ctx.stroke();
    } else if (k === 'text') {
      const q = w2s(p.x, p.y); const px = Math.max(7, Math.min(380, (Number(p.height) || 2.5) * C.view.scale));
      ctx.translate(q.x + shift.x, q.y + shift.y); ctx.rotate(-(Number(p.rotation) || 0) * Math.PI / 180);
      ctx.font = `600 ${px}px "Microsoft YaHei", "Segoe UI", sans-serif`; ctx.textBaseline = 'alphabetic';
      const lines = String(p.text || '').split(/\r?\n/);
      lines.forEach((line, i) => ctx.fillText(line, 0, i * px * 1.25));
    } else if (k === 'point') { const q = P(p.x, p.y); ctx.beginPath(); ctx.moveTo(q[0] - 5, q[1]); ctx.lineTo(q[0] + 5, q[1]); ctx.moveTo(q[0], q[1] - 5); ctx.lineTo(q[0], q[1] + 5); ctx.stroke(); }
    else if (k === 'bbox') {
      const a = P(p.x0, p.y1), b = P(p.x1, p.y0); ctx.setLineDash([5, 3]); ctx.strokeRect(a[0] + shift.x, a[1] + shift.y, Math.max(1, b[0] - a[0]), Math.max(1, b[1] - a[1]));
    }
    ctx.restore();
  }
  function draw() {
    const cv = $c('#cadCanvas'); if (!cv) return;
    const { w, h, dpr } = C.size; if (w < 10 || h < 10) return;
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fbfaf5'; ctx.fillRect(0, 0, w, h);
    if (C.grid) drawGrid(ctx, w, h);
    drawAxes(ctx, w, h);
    if (!C.scene) return;
    const layerMap = Object.fromEntries(C.scene.layers.map(l => [l.name, l]));
    const drag = C.drag && C.drag.moved ? C.drag : null;
    const delta = drag ? { x: drag.curSx - drag.startSx, y: drag.curSy - drag.startSy } : null;
    for (const e of C.scene.entities) {
      const l = layerMap[e.layer]; if (l && !l.visible) continue;
      const selected = C.selected.has(e.id) && !drag;
      for (const p of e.prims || []) drawPrim(ctx, p, selected ? { color: '#c8563b', width: 2.5 } : {});
    }
    if (drag) {
      for (const e of C.scene.entities) if (C.selected.has(e.id)) for (const p of e.prims || []) drawPrim(ctx, p, { color: '#c8563b', width: 2.2, delta });
    }
    for (const e of C.scene.entities) {
      if (!C.selected.has(e.id) || !Array.isArray(e.bbox)) continue;
      const [x0, y0, x1, y1] = e.bbox; const a = w2s(x0, y1), b = w2s(x1, y0);
      ctx.save(); ctx.strokeStyle = 'rgba(200,86,59,.75)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
      ctx.strokeRect(a.x + (delta?.x || 0), a.y + (delta?.y || 0), Math.max(2, b.x - a.x), Math.max(2, b.y - a.y)); ctx.restore();
    }
    drawDraft(ctx);
    if (C.cursor.sx >= 0) { ctx.save(); ctx.strokeStyle = 'rgba(40,90,110,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(C.cursor.sx - 6, C.cursor.sy); ctx.lineTo(C.cursor.sx + 6, C.cursor.sy); ctx.moveTo(C.cursor.sx, C.cursor.sy - 6); ctx.lineTo(C.cursor.sx, C.cursor.sy + 6); ctx.stroke(); ctx.restore(); }
  }
  function drawGrid(ctx, w, h) {
    const raw = 42 / C.view.scale, pow = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, raw))));
    const m = raw / pow; const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * pow;
    const tl = s2w(0, 0), br = s2w(w, h);
    ctx.save(); ctx.strokeStyle = '#ece7dc'; ctx.lineWidth = 1;
    const xs = Math.floor(tl.x / step) * step, ys = Math.floor(br.y / step) * step;
    let guard = 0;
    for (let x = xs; x <= br.x && guard < 300; x += step, guard++) { const sx = w2s(x, 0).x; ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke(); }
    guard = 0;
    for (let y = ys; y <= tl.y && guard < 300; y += step, guard++) { const sy = w2s(0, y).y; ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke(); }
    ctx.restore();
  }
  function drawAxes(ctx, w, h) {
    const o = w2s(0, 0); ctx.save(); ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(178,72,54,.55)'; ctx.beginPath(); ctx.moveTo(0, o.y); ctx.lineTo(w, o.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(32,118,102,.55)'; ctx.beginPath(); ctx.moveTo(o.x, 0); ctx.lineTo(o.x, h); ctx.stroke();
    ctx.restore();
  }
  function previewStroke(ctx, color = '#0f8b86') { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.setLineDash([5, 4]); }
  function drawDraft(ctx) {
    if (C.tool === 'select') return;
    const d = C.draft, cur = { x: C.cursor.wx, y: C.cursor.wy };
    if (!d.length && !['column'].includes(C.tool)) return;
    previewStroke(ctx);
    const P = (x, y) => { const q = w2s(x, y); return [q.x, q.y]; };
    if (C.tool === 'line' || C.tool === 'wall' || C.tool === 'window') {
      const a = P(d[0][0], d[0][1]), b = P(cur.x, cur.y); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
    } else if (C.tool === 'rect') { const a = P(d[0][0], d[0][1]), b = P(cur.x, cur.y); ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    else if (C.tool === 'circle') { const c = w2s(d[0][0], d[0][1]), r = Math.hypot(cur.x - d[0][0], cur.y - d[0][1]) * C.view.scale; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke(); }
    else if (C.tool === 'arc') {
      const center = d[0]; let r = Math.hypot(cur.x - center[0], cur.y - center[1]);
      if (d[1]) r = Math.hypot(d[1][0] - center[0], d[1][1] - center[1]);
      const a0 = d[1] ? Math.atan2(d[1][1] - center[1], d[1][0] - center[0]) * 180 / Math.PI : 0;
      let a1 = Math.atan2(cur.y - center[1], cur.x - center[0]) * 180 / Math.PI; if (a1 <= a0) a1 += 360;
      const steps = Math.max(12, Math.ceil((a1 - a0) / 5)); ctx.beginPath();
      for (let i = 0; i <= steps; i++) { const a = (a0 + (a1 - a0) * i / steps) * Math.PI / 180; const q = P(center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)); if (!i) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); }
      ctx.stroke();
    } else if (C.tool === 'polyline') { ctx.beginPath(); const first = P(d[0][0], d[0][1]); ctx.moveTo(...first); for (let i = 1; i < d.length; i++) ctx.lineTo(...P(d[i][0], d[i][1])); ctx.lineTo(...P(cur.x, cur.y)); ctx.stroke(); }
    else if (C.tool === 'door') {
      const a = P(d[0][0], d[0][1]), b = P(cur.x, cur.y), hx = d[0][0], hy = d[0][1]; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
      const r = Math.hypot(cur.x - hx, cur.y - hy); let aa = Math.atan2(cur.y - hy, cur.x - hx) * 180 / Math.PI; const ae = aa + (Number(C.opts.doorSwing) || 90);
      for (let i = 0; i <= 18; i++) { const t = (aa + (ae - aa) * i / 18) * Math.PI / 180; const p = P(hx + r * Math.cos(t), hy + r * Math.sin(t)); if (!i) ctx.moveTo(...p); else ctx.lineTo(...p); } ctx.stroke();
    } else if (C.tool === 'column') {
      const w = Number(C.opts.columnWidth) || 400, hh = C.opts.columnShape === 'round' ? w : (Number(C.opts.columnDepth) || 400);
      const c = w2s(cur.x, cur.y); if (C.opts.columnShape === 'round') { ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(1, w / 2 * C.view.scale), 0, Math.PI * 2); ctx.stroke(); }
      else ctx.strokeRect(c.x - w / 2 * C.view.scale, c.y - hh / 2 * C.view.scale, Math.max(1, w * C.view.scale), Math.max(1, hh * C.view.scale));
    } else if (C.tool === 'dimension' && d.length) { const a = P(d[0][0], d[0][1]), b = P(d[d.length - 1][0], d[d.length - 1][1]), q = P(cur.x, cur.y); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...q); ctx.stroke(); }
    ctx.restore();
  }

  /* ───────────── hit testing & pointer ───────────── */
  function segDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy; if (l2 < 1e-12) return Math.hypot(px - ax, py - ay); let t = ((px - ax) * dx + (py - ay) * dy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (ax + dx * t), py - (ay + dy * t)); }
  function hitTest(sx, sy) {
    if (!C.scene) return '';
    const layerMap = Object.fromEntries(C.scene.layers.map(l => [l.name, l]));
    for (let i = C.scene.entities.length - 1; i >= 0; i--) {
      const e = C.scene.entities[i], l = layerMap[e.layer] || {}; if (!l.visible || l.locked) continue;
      let best = Infinity;
      for (const p of e.prims || []) {
        const k = p.kind;
        if (k === 'line') { const a = w2s(p.x1, p.y1), b = w2s(p.x2, p.y2); best = Math.min(best, segDist(sx, sy, a.x, a.y, b.x, b.y)); }
        else if (k === 'polyline') { const pts = p.points || []; for (let j = 1; j < pts.length; j++) { const a = w2s(pts[j - 1][0], pts[j - 1][1]), b = w2s(pts[j][0], pts[j][1]); best = Math.min(best, segDist(sx, sy, a.x, a.y, b.x, b.y)); } if (p.closed && pts.length > 2) { const a = w2s(pts[pts.length - 1][0], pts[pts.length - 1][1]), b = w2s(pts[0][0], pts[0][1]); best = Math.min(best, segDist(sx, sy, a.x, a.y, b.x, b.y)); } }
        else if (k === 'circle') { const c = w2s(p.cx, p.cy); best = Math.min(best, Math.abs(Math.hypot(sx - c.x, sy - c.y) - p.r * C.view.scale)); }
        else if (k === 'arc') { const a0 = p.start, a1 = p.end <= a0 ? p.end + 360 : p.end; let prev = null; for (let j = 0; j <= 20; j++) { const a = (a0 + (a1 - a0) * j / 20) * Math.PI / 180; const q = w2s(p.cx + p.r * Math.cos(a), p.cy + p.r * Math.sin(a)); if (prev) best = Math.min(best, segDist(sx, sy, prev.x, prev.y, q.x, q.y)); prev = q; } }
        else if (k === 'text' || k === 'bbox') { const bb = e.bbox; const a = w2s(bb[0], bb[3]), b = w2s(bb[2], bb[1]); if (sx >= a.x - 3 && sx <= b.x + 3 && sy >= a.y - 3 && sy <= b.y + 3) best = Math.min(best, 0); }
      }
      if (best <= 7) return e.id;
    }
    return '';
  }
  function canvasEvt(e) { const cv = $c('#cadCanvas'), r = cv.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; }
  function updateCursor(sx, sy) { const w = s2w(sx, sy); C.cursor = { sx, sy, wx: w.x, wy: w.y }; }
  function onCanvasDown(e) {
    if (!C.scene) return;
    const pt = canvasEvt(e); updateCursor(pt.sx, pt.sy);
    if (e.button === 1 || e.button === 2) { C.pan = { sx: pt.sx, sy: pt.sy, ox: C.view.ox, oy: C.view.oy }; e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {} return; }
    if (e.button !== 0) return;
    if (C.tool === 'select') {
      const hit = hitTest(pt.sx, pt.sy);
      if (hit) {
        if (e.shiftKey) { if (C.selected.has(hit)) C.selected.delete(hit); else C.selected.add(hit); }
        else if (!C.selected.has(hit)) C.selected = new Set([hit]);
        C.drag = { startSx: pt.sx, startSy: pt.sy, curSx: pt.sx, curSy: pt.sy, startW: s2w(pt.sx, pt.sy), moved: false };
        paintRight(); draw();
      } else { C.selected.clear(); paintRight(); draw(); }
    } else { C.click = { sx: pt.sx, sy: pt.sy }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {} }
  }
  function onCanvasMove(e) {
    const pt = canvasEvt(e); updateCursor(pt.sx, pt.sy);
    if (C.pan) { C.view.ox = C.pan.ox + (pt.sx - C.pan.sx); C.view.oy = C.pan.oy + (pt.sy - C.pan.sy); draw(); return; }
    if (C.drag) { C.drag.curSx = pt.sx; C.drag.curSy = pt.sy; if (!C.drag.moved && Math.hypot(pt.sx - C.drag.startSx, pt.sy - C.drag.startSy) > 4) C.drag.moved = true; draw(); paintHud(); return; }
    draw(); paintHud();
  }
  function onCanvasUp(e) {
    const pt = canvasEvt(e); updateCursor(pt.sx, pt.sy);
    if (C.pan) { C.pan = null; draw(); return; }
    if (C.drag) {
      const drag = C.drag; C.drag = null;
      if (drag.moved) {
        const w = s2w(pt.sx, pt.sy), dx = w.x - drag.startW.x, dy = w.y - drag.startW.y;
        if (Math.hypot(dx, dy) > 1e-9) transformSelected({ op: 'move', dx, dy });
        else draw();
      } else draw();
      return;
    }
    if (C.click) { const c = C.click; C.click = null; if (Math.hypot(pt.sx - c.sx, pt.sy - c.sy) <= 7) handleToolClick(s2w(pt.sx, pt.sy)); }
  }
  function onCanvasDblClick(e) {
    if (C.tool === 'polyline' && C.draft.length >= 2) { const pts = C.draft.slice(); C.draft = []; submitPolyline(pts); }
  }
  function onCanvasWheel(e) {
    if (!C.scene) return; e.preventDefault();
    const pt = canvasEvt(e); const before = s2w(pt.sx, pt.sy); const factor = Math.exp(-e.deltaY * 0.0012); const next = Math.max(1e-7, Math.min(1e7, C.view.scale * factor));
    C.view.scale = next; C.view.ox = pt.sx - before.x * next; C.view.oy = pt.sy + before.y * next; draw(); paintHud();
  }
  async function submitPolyline(pts) { if (pts.length < 2) return; await addEntity({ kind: 'polyline', points: pts, closed: !!C.opts.polyClosed, layer: C.activeLayer }); }
  async function handleToolClick(w) {
    const o = C.opts;
    if (C.tool === 'line') {
      if (!C.draft.length) { C.draft = [[w.x, w.y]]; }
      else { const start = C.draft[0]; C.draft = []; await addEntity({ kind: 'line', start, end: [w.x, w.y], layer: C.activeLayer }); }
    } else if (C.tool === 'rect') {
      if (!C.draft.length) C.draft = [[w.x, w.y]];
      else { const a = C.draft[0]; C.draft = []; await addEntity({ kind: 'rect', x1: a[0], y1: a[1], x2: w.x, y2: w.y, layer: C.activeLayer }); }
    } else if (C.tool === 'circle') {
      if (!C.draft.length) C.draft = [[w.x, w.y]];
      else { const c = C.draft[0], r = Math.hypot(w.x - c[0], w.y - c[1]); C.draft = []; await addEntity({ kind: 'circle', center: c, radius: r, layer: C.activeLayer }); }
    } else if (C.tool === 'arc') {
      C.draft.push([w.x, w.y]);
      if (C.draft.length >= 3) {
        const c = C.draft[0], s = C.draft[1], e = C.draft[2], r = Math.hypot(s[0] - c[0], s[1] - c[1]);
        const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]) * 180 / Math.PI, a1 = Math.atan2(e[1] - c[1], e[0] - c[0]) * 180 / Math.PI;
        C.draft = []; await addEntity({ kind: 'arc', center: c, radius: r, start_angle: a0, end_angle: a1, layer: C.activeLayer });
      }
    } else if (C.tool === 'polyline') {
      C.draft.push([w.x, w.y]); paintHud(); draw();
    } else if (C.tool === 'wall' || C.tool === 'window') {
      if (!C.draft.length) C.draft = [[w.x, w.y]];
      else { const s = C.draft[0]; C.draft = []; await addEntity(C.tool === 'wall' ? { kind: 'wall', start: s, end: [w.x, w.y], width: o.wallWidth, layer: C.activeLayer } : { kind: 'window', start: s, end: [w.x, w.y], thickness: o.windowThickness, layer: C.activeLayer }); }
    } else if (C.tool === 'door') {
      if (!C.draft.length) C.draft = [[w.x, w.y]];
      else { const h = C.draft[0]; C.draft = []; await addEntity({ kind: 'door', hinge: h, swing: [w.x, w.y], thickness: o.doorThickness, swing_angle: o.doorSwing, layer: C.activeLayer }); }
    } else if (C.tool === 'column') {
      await addEntity({ kind: 'column', position: [w.x, w.y], width: o.columnWidth, depth: o.columnDepth, shape: o.columnShape, layer: C.activeLayer });
    } else if (C.tool === 'text') {
      await addEntity({ kind: 'text', insert: [w.x, w.y], text: o.textContent || '文字标注', height: o.textHeight, layer: C.activeLayer });
    } else if (C.tool === 'dimension') {
      C.draft.push([w.x, w.y]);
      if (C.draft.length >= 3) { const d = C.draft; C.draft = []; await addEntity({ kind: 'dimension', p1: d[0], p2: d[1], base: d[2], layer: C.activeLayer }); }
    }
    paintHud(); draw();
  }

  /* ───────────── backend mutations ───────────── */
  function selectNew(res) { return res.handles || []; }
  async function addEntity(payload) {
    if (!C.doc) return;
    try {
      const res = await api(`/api/cad/docs/${C.doc.id}/entity`, { method: 'POST', body: payload });
      C.status = `已绘制 ${payload.kind}`; applyScene(res.scene, { select: selectNew(res) });
    } catch (err) { fail(err); C.draft = []; paintHud(); draw(); }
  }
  async function mutateCad(sub, body, opts = {}) {
    if (!C.doc) return;
    try { const res = await api(`/api/cad/docs/${C.doc.id}/${sub}`, { method: 'POST', body }); if (res.scene) applyScene(res.scene, opts); else if (sub === 'undo' || sub === 'redo') applyScene(res.document, opts); return res; }
    catch (err) { fail(err); return null; }
  }
  async function deleteSelected() { if (!C.selected.size) return; const res = await mutateCad('delete', { handles: Array.from(C.selected) }, { select: [] }); if (res) C.status = `已删除 ${res.handles.length} 个实体`; }
  async function transformSelected(spec) { if (!C.selected.size) return; const ev = C.scene.entities.filter(e => C.selected.has(e.id)); const xs = [], ys = []; for (const e of ev) { if (Array.isArray(e.bbox)) { xs.push(e.bbox[0], e.bbox[2]); ys.push(e.bbox[1], e.bbox[3]); } } const center = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; const body = { handles: Array.from(C.selected), ...spec }; if (['rotate', 'scale', 'mirror'].includes(spec.op)) body.center = center; const res = await mutateCad('transform', body, spec.op === 'copy' ? { select: null } : { select: null }); if (res) { C.status = `变换完成：${spec.op}`; if (spec.op === 'copy') C.selected = new Set(res.handles || []); paintRight(); } }
  async function applyEntityProps() {
    if (C.selected.size !== 1) return; const id = Array.from(C.selected)[0], e = C.scene.entities.find(x => x.id === id); if (!e) return;
    const changes = { layer: $c('#cadPropLayer')?.value || e.layer };
    const colorVal = $c('#cadPropColorReset')?.dataset?.reset === '1' ? 'bylayer' : ($c('#cadPropColor')?.value || e.color);
    if (colorVal) changes.color = colorVal;
    const num = id => $c(id) ? Number($c(id).value) : 0;
    if (e.type === 'LINE') Object.assign(changes, { start: [num('#cadPx1'), num('#cadPy1')], end: [num('#cadPx2'), num('#cadPy2')] });
    else if (e.type === 'CIRCLE') Object.assign(changes, { center: [num('#cadPcx'), num('#cadPcy')], radius: num('#cadPr') });
    else if (e.type === 'ARC') Object.assign(changes, { center: [num('#cadPcx'), num('#cadPcy')], radius: num('#cadPr'), start_angle: num('#cadPa1'), end_angle: num('#cadPa2') });
    else if (e.type === 'LWPOLYLINE') { const pts = String($c('#cadPpoints')?.value || '').split(/\r?\n/).map(s => s.split(',').map(v => Number(v.trim()))).filter(p => p.length >= 2 && p.every(Number.isFinite)); Object.assign(changes, { points: pts, closed: !!$c('#cadPclosed')?.checked }); }
    else if (e.type === 'TEXT' || e.type === 'MTEXT') Object.assign(changes, { text: $c('#cadPtext')?.value ?? '', insert: [num('#cadPix'), num('#cadPiy')], height: num('#cadPh'), rotation: num('#cadProt') });
    const res = await mutateCad('entity/update', { handle: id, changes }, { select: [id] });
    if (res) { C.status = '属性已更新'; const reset = $c('#cadPropColorReset'); if (reset) delete reset.dataset.reset; paintRight(); }
  }
  /* ───────────── actions & modals ───────────── */
  async function onCadAct(act) {
    if (act === 'new') return openNewModal();
    if (act === 'open') return $c('#cadFileInput')?.click();
    if (act === 'batch') return openBatch();
    if (act === 'toolbox') return openToolbox();
    if (act === 'vision-photo') return $c('#cadPhotoInput')?.click();
    if (act === 'vision-video') return $c('#cadVideoInput')?.click();
    if (act === 'measure') return openMeasureModal();
    if (act === 'model3d') return open3dViewer();
    if (act === 'jz') return openJzPanel();
    if (act === 'office') return window.MohCADOffice && window.MohCADOffice.open();
    if (!C.doc) { toast('请先打开或新建一份 CAD 图纸', 'error'); return; }
    if (act === 'undo') return mutateCad('undo', {}, { select: [] });
    if (act === 'redo') return mutateCad('redo', {}, { select: [] });
    if (act === 'fit') { C.fitPending = true; paintAll(); return; }
    if (act === 'grid') { C.grid = !C.grid; paintToolbar(); draw(); return; }
    if (act === 'save-dxf' || act === 'save-dwg' || act === 'export-pdf') {
      const fmt = act === 'save-dxf' ? 'dxf' : act === 'save-dwg' ? 'dwg' : 'pdf';
      try { const res = await withBusy(`正在导出 ${fmt.toUpperCase()}…`, () => api(`/api/cad/docs/${C.doc.id}/export`, { method: 'POST', body: { format: fmt } })); C.status = `已导出 ${res.output}`; paintHud(); toast(`已导出 ${fmt.toUpperCase()}：${res.output}`, 'ok', 5200); }
      catch (err) { fail(err); }
    }
  }
  function openNewModal() {
    showModal(`${modalHead('NEW CAD DRAWING', '新建 CAD 图纸', '创建 R2018 DXF，预置 A-WALL / A-DOOR / A-WINDOW / A-COLS / A-ANNO / A-DIMS 图层。')}<form id="cadNewForm" class="modal-body"><div class="field"><label>图纸名称</label><input id="cadNewTitle" class="input" value="未命名图纸" maxlength="80"></div><div class="modal-note">${ico('info', 14)} 新图纸单位为毫米；可绘制直线、多段线、圆、圆弧、文字、墙、门、窗、柱与标注，并可导出 DXF / DWG / PDF。</div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('new', 15)} 创建并打开</button></div></form>`, 'narrow');
    $c('#cadNewForm')?.addEventListener('submit', async e => {
      e.preventDefault(); const title = String($c('#cadNewTitle')?.value || '未命名图纸').trim() || '未命名图纸';
      try { const res = await withBusy('正在创建图纸…', () => api('/api/cad/new', { method: 'POST', body: { title } })); closeModal(); applyScene(res.document, { fit: true }); toast('已创建 CAD 图纸', 'ok', 2400); } catch (err) { fail(err); }
    });
  }
  function openLayerModal() {
    if (!C.doc) { toast('先打开图纸', 'error'); return; }
    showModal(`${modalHead('NEW CAD LAYER', '新建图层', '图层控制颜色、线型、线宽与可见性。')}<form id="cadLayerForm" class="modal-body"><div class="field"><label>图层名</label><input id="cadLayerName" class="input" value="A-NEW" maxlength="80"></div><div class="cad-grid2"><div class="field"><label>颜色</label><input id="cadLayerColor" type="color" value="#2b7a91"></div><div class="field"><label>线宽 1/100 mm（-3 默认）</label><input id="cadLayerLw" class="input" type="number" min="-3" max="211" value="25"></div></div><div class="field"><label>线型</label><select id="cadLayerLt" class="input"><option>Continuous</option><option>DASHED</option><option>HIDDEN</option><option>CENTER</option><option>DASHDOT</option></select></div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">创建图层</button></div></form>`, 'narrow');
    $c('#cadLayerForm')?.addEventListener('submit', async e => {
      e.preventDefault(); const body = { action: 'add', name: $c('#cadLayerName')?.value.trim(), color: $c('#cadLayerColor')?.value, lineweight: Number($c('#cadLayerLw')?.value), linetype: $c('#cadLayerLt')?.value };
      try { const res = await api(`/api/cad/docs/${C.doc.id}/layer`, { method: 'POST', body }); closeModal(); applyScene(res.scene); C.activeLayer = body.name; paintLayers(); toast('图层已创建', 'ok', 2000); } catch (err) { fail(err); }
    });
  }
  async function onShellClick(e) {
    const act = e.target.closest('[data-cad-act]'); if (act) { await onCadAct(act.dataset.cadAct); return; }
    const tool = e.target.closest('[data-cad-tool]'); if (tool) { C.tool = tool.dataset.cadTool; C.draft = []; C.status = ''; paintAll(); return; }
    const open = e.target.closest('[data-cad-open]'); if (open) { try { const res = await api(`/api/cad/docs/${open.dataset.cadOpen}`); applyScene(res, { fit: true }); } catch (err) { fail(err); } return; }
    const eye = e.target.closest('[data-cad-layer-eye]'); if (eye) { e.stopPropagation(); const name = eye.dataset.cadLayerEye, l = C.scene.layers.find(x => x.name === name); if (l) await mutateCad('layer', { action: 'update', name, visible: !l.visible }, {}); return; }
    const del = e.target.closest('[data-cad-layer-del]'); if (del) { e.stopPropagation(); const name = del.dataset.cadLayerDel; if (name === '0' || name.toLowerCase() === 'defpoints') { toast('系统图层不能删除', 'error'); return; } await mutateCad('layer', { action: 'delete', name, reassign: '0' }, {}); C.status = '图层已删除'; paintAll(); return; }
    const layer = e.target.closest('[data-cad-layer]'); if (layer) { C.activeLayer = layer.dataset.cadLayer; paintLayers(); C.status = `当前绘图层：${C.activeLayer}`; paintHud(); return; }
    if (e.target.closest('#cadLayerAdd')) { openLayerModal(); return; }
    if (e.target.closest('#cadRefreshDocs')) { loadMeta(true); return; }
    if (e.target.closest('#cadPropApply')) { await applyEntityProps(); return; }
    if (e.target.closest('#cadPropColorReset')) { const b = e.target.closest('#cadPropColorReset'); b.dataset.reset = '1'; b.classList.add('active'); return; }
    const xf = e.target.closest('[data-cad-xf]');
    if (xf) {
      const op = xf.dataset.cadXf; if (op === 'delete') { await deleteSelected(); return; }
      if (op === 'move' || op === 'copy') return transformSelected({ op, dx: Number($c('#cadXfDx')?.value) || 0, dy: Number($c('#cadXfDy')?.value) || 0 });
      if (op === 'rotate') return transformSelected({ op, angle: Number($c('#cadXfAngle')?.value) || 0 });
      if (op === 'scale') return transformSelected({ op, factor: Number($c('#cadXfFactor')?.value) || 1 });
      if (op === 'mirror-v') return transformSelected({ op: 'mirror', axis: 'vertical' });
      if (op === 'mirror-h') return transformSelected({ op: 'mirror', axis: 'horizontal' });
    }
  }
  function onShellInput(e) {
    const t = e.target; if (!t || !t.dataset) return;
    const opt = t.dataset.cadOpt; if (!opt) return;
    C.opts[opt] = t.type === 'checkbox' ? !!t.checked : (t.type === 'number' ? Number(t.value) : t.value);
  }
  function onShellChange(e) {
    const t = e.target; if (!t || !t.dataset) return;
    const opt = t.dataset.cadOpt; if (!opt) return;
    C.opts[opt] = t.type === 'checkbox' ? !!t.checked : (t.type === 'number' ? Number(t.value) : t.value); draw();
  }
  document.addEventListener('keydown', e => {
    if (state.tab !== 'cad' || $c('#modalRoot .modal-card')) return;
    const t = e.target, editing = t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
    if (editing) return;
    if (e.key === 'Escape') { if (C.draft.length) { C.draft = []; C.click = null; paintHud(); draw(); } else if (C.selected.size) { C.selected.clear(); paintRight(); draw(); } else if (C.tool !== 'select') { C.tool = 'select'; paintAll(); } return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (C.selected.size) { e.preventDefault(); deleteSelected(); } return; }
    if (e.key === 'Enter' && C.tool === 'polyline' && C.draft.length >= 2) { e.preventDefault(); const pts = C.draft.slice(); C.draft = []; submitPolyline(pts); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (C.doc) mutateCad(e.shiftKey ? 'redo' : 'undo', {}, { select: [] }); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); if (C.doc) mutateCad('redo', {}, { select: [] }); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onCadAct('save-dxf'); }
  });

  /* ───────────── CAD / architecture toolbox ───────────── */
  let _toolSearchTimer = null;
  function toolboxCommands() {
    const T = C.toolbox, cat = T.catalog; if (!cat) return [];
    const q = String(T.search || '').trim().toLowerCase();
    return (cat.commands || []).filter(x => {
      if (q) return (x.label + ' ' + x.hint + ' ' + x.id + ' ' + x.group).toLowerCase().includes(q);
      return T.group === '*' || x.group === T.group;
    });
  }
  function toolboxCmd(id) { return ((C.toolbox.catalog && C.toolbox.catalog.commands) || []).find(x => x.id === id) || null; }
  function resetToolValues(cmd) {
    C.toolbox.values = {};
    for (const p of (cmd && cmd.params) || []) C.toolbox.values[p.key] = p.default !== undefined ? p.default : (p.type === 'checkbox' ? false : '');
  }
  function paintToolbox() {
    const root = $c('#cadToolboxRoot'), T = C.toolbox; if (!root) return;
    if (!T.catalog) { root.innerHTML = `<div class="mob6-loading"><span class="spinner"></span> ${escC(T.error || '正在加载 CAD 工具箱…')}</div>`; return; }
    const cat = T.catalog, visible = toolboxCommands();
    if (!visible.some(x => x.id === T.active)) { const first = visible[0]; T.active = first ? first.id : ''; resetToolValues(first); T.result = null; }
    const cmd = toolboxCmd(T.active);
    const groups = [['*', '全部工具', cat.commands.length], ...(cat.groups || []).map(g => [g, g, cat.commands.filter(x => x.group === g).length])];
    const groupHtml = groups.map(([id, label, n]) => `<button type="button" class="cad-tbg-btn ${T.group === id && !T.search ? 'active' : ''}" data-cad-tgroup="${escC(id)}"><span>${escC(label)}</span><em>${n}</em></button>`).join('');
    const cards = visible.map(x => `<button type="button" class="cad-tcmd ${T.active === x.id ? 'active' : ''}" data-cad-tcmd="${escC(x.id)}"><b>${escC(x.label)}</b><small>${escC(x.group)}${x.needs_selection ? ' · 需选择' : ''}</small></button>`).join('') || `<div class="cad-tempty">没有匹配的命令。换一个关键词或分类。</div>`;
    let detail = `<div class="cad-tempty">选择左侧命令查看参数。</div>`;
    if (cmd) {
      const fields = (cmd.params || []).map(p => {
        const val = T.values[p.key] !== undefined ? T.values[p.key] : (p.default !== undefined ? p.default : '');
        if (p.type === 'select') return `<label class="cad-field"><span>${escC(p.label)}</span><select class="input" data-tparam="${escC(p.key)}">${(p.options || []).map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${escC(v)}" ${String(val) === String(v) ? 'selected' : ''}>${escC(l)}</option>`; }).join('')}</select></label>`;
        if (p.type === 'textarea') return `<label class="cad-field"><span>${escC(p.label)}</span><textarea class="input mono" rows="4" data-tparam="${escC(p.key)}">${escC(val)}</textarea></label>`;
        if (p.type === 'checkbox') return `<label class="cad-check"><input type="checkbox" data-tparam="${escC(p.key)}" ${val ? 'checked' : ''}><span>${escC(p.label)}</span></label>`;
        return `<label class="cad-field"><span>${escC(p.label)}</span><input class="input ${p.type === 'number' ? '' : 'mono'}" type="${p.type === 'number' ? 'number' : 'text'}" step="any" data-tparam="${escC(p.key)}" value="${escC(val)}"></label>`;
      }).join('');
      const selNote = cmd.needs_selection ? `<span class="cad-tb-sel ${C.selected.size ? 'ok' : 'warn'}">${C.selected.size ? `已选择 ${C.selected.size} 个实体` : '该命令需要先在画布选择实体'}</span>` : `<span class="cad-tb-sel ok">无需选择</span>`;
      const result = T.result ? `<div class="cad-tb-result"><b>${escC(T.result.label || T.result.tool)}</b><p>${escC(T.result.message || '')}</p>${Object.keys(T.result.result || {}).length ? `<pre>${escC(JSON.stringify(T.result.result, null, 2).slice(0, 2800))}</pre>` : ''}</div>` : '';
      detail = `<div class="cad-tb-detail-head"><div><small>${escC(cmd.group)} · ${escC(cmd.id)}</small><h3>${escC(cmd.label)}</h3></div><span class="cad-badge">${(cmd.params || []).length} 参数</span></div><p class="cad-tb-hint">${escC(cmd.hint || '执行该 CAD 工具。')}</p><div class="cad-tb-context">${selNote}<span class="cad-tb-sel">当前绘图层：${escC(C.activeLayer || '0')}</span>${C.doc ? `<span class="cad-tb-sel">${escC(C.doc.title)}</span>` : '<span class="cad-tb-sel warn">尚未打开图纸</span>'}</div><div class="cad-tb-form">${fields || '<div class="cad-tb-hint">该命令无需参数，直接执行。</div>'}</div><div class="cad-tb-runrow"><button type="button" class="btn primary" id="cadToolRun" ${C.doc ? '' : 'disabled'}>${ico('spark', 15)} 执行 ${escC(cmd.label)}</button><button type="button" class="btn" id="cadToolClose">关闭</button></div>${T.error ? `<div class="mob6-error">${ico('info', 15)} ${escC(T.error)}</div>` : ''}${result}`;
    }
    root.innerHTML = `<div class="cad-tb-layout"><aside class="cad-tb-groups"><div class="cad-tb-side-title">工具分类</div>${groupHtml}</aside><section class="cad-tb-list"><div class="cad-tb-searchrow"><input id="cadToolSearch" class="input" type="search" placeholder="搜索工具，如 轴网、圆角、房间、填充、楼梯…" value="${escC(T.search || '')}"><span>${visible.length} 个命令</span></div><div class="cad-tb-cards">${cards}</div><div class="cad-tb-foot">共 ${cat.count} 个本地 CAD / 建筑命令 · 结果写入当前 DXF，可撤销/另存</div></section><section class="cad-tb-detail" id="cadToolDetail">${detail}</section></div>`;
  }
  async function openToolbox() {
    const T = C.toolbox; T.result = null; T.error = '';
    showModal(`${modalHead('CAD & ARCHITECTURE TOOLBOX', 'CAD / 建筑工具箱', '按中望建筑功能树重组：图层控制、修改工具、查询测量、文字表格、标注符号、轴网与柱、房间楼梯屋顶、场地防火、图块图案。所有命令本地执行并写入当前 DXF。')}<div class="modal-body cad-toolbox-body" id="cadToolboxRoot"><div class="mob6-loading"><span class="spinner"></span> 正在加载 CAD 工具箱…</div></div>`, 'mob6-modal cad-toolbox-modal');
    const root = $c('#cadToolboxRoot');
    root.addEventListener('click', onToolboxClick);
    root.addEventListener('input', onToolboxInput);
    root.addEventListener('change', onToolboxInput);
    paintToolbox();
    if (!T.catalog && !T.loading) {
      T.loading = true;
      try { T.catalog = await api('/api/cad/tools'); if (!T.group) T.group = (T.catalog.groups || [])[0] || '*'; const first = toolboxCommands()[0]; T.active = first ? first.id : ''; resetToolValues(first); }
      catch (err) { T.error = err.message || String(err); }
      finally { T.loading = false; paintToolbox(); }
    }
  }
  function onToolboxClick(e) {
    const T = C.toolbox, t = e.target;
    const g = t.closest('[data-cad-tgroup]');
    if (g) { T.group = g.dataset.cadTgroup; T.search = ''; T.result = null; T.error = ''; T.active = ''; paintToolbox(); return; }
    const c = t.closest('[data-cad-tcmd]');
    if (c) { T.active = c.dataset.cadTcmd; resetToolValues(toolboxCmd(T.active)); T.result = null; T.error = ''; paintToolbox(); return; }
    if (t.closest('#cadToolRun')) { runToolboxCommand(); return; }
    if (t.closest('#cadToolClose')) { closeModal(); }
  }
  function onToolboxInput(e) {
    const T = C.toolbox, t = e.target;
    if (t.id === 'cadToolSearch') {
      T.search = t.value;
      clearTimeout(_toolSearchTimer);
      _toolSearchTimer = setTimeout(() => { paintToolbox(); const el = $c('#cadToolSearch'); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} } }, 180);
      return;
    }
    const key = t.dataset && t.dataset.tparam;
    if (key) T.values[key] = t.type === 'checkbox' ? !!t.checked : (t.type === 'number' ? t.value : t.value);
  }
  async function runToolboxCommand() {
    const T = C.toolbox, cmd = toolboxCmd(T.active); if (!cmd) return;
    if (!C.doc) { toast('请先打开或新建 CAD 图纸', 'error'); return; }
    if (cmd.needs_selection && !C.selected.size) { T.error = '请先在画布选择实体，再执行该命令'; paintToolbox(); return; }
    const params = { ...(T.values || {}), active_layer: C.activeLayer || '0' };
    T.error = '';
    try {
      const res = await api(`/api/cad/docs/${C.doc.id}/tool`, { method: 'POST', body: { tool: cmd.id, params, selected: Array.from(C.selected) } });
      T.result = res; applyScene(res.scene, { select: res.select_result ? res.handles : null }); paintToolbox();
    } catch (err) { T.error = err.message || String(err); paintToolbox(); }
  }

  /* ───────────── 3D 体量预览与导出 ───────────── */
  function hexRgb(hex) { const s = String(hex || '#b9b1a5').replace('#', ''); return [parseInt(s.slice(0, 2), 16) || 180, parseInt(s.slice(2, 4), 16) || 170, parseInt(s.slice(4, 6), 16) || 160]; }
  function paint3dModal() {
    const root = $c('#cad3dRoot'), st = C.model3d; if (!root) return;
    if (st.loading) { root.innerHTML = `<div class="mob6-loading"><span class="spinner"></span> 正在从二维图层重建三维体量…</div>`; return; }
    if (st.error || !st.data) { root.innerHTML = `<div class="mob6-error">${ico('info', 15)} ${escC(st.error || '三维模型生成失败')}</div><div class="cad-tb-runrow"><button type="button" class="btn" id="cad3dClose">关闭</button><button type="button" class="btn primary" id="cad3dRegen">重试</button></div>`; return; }
    const s = st.data.stats || {};
    root.innerHTML = `<div class="cad3d-layout"><div class="cad3d-stage"><canvas id="cad3dCanvas"></canvas><div class="cad3d-hud">拖动旋转 · 滚轮缩放 · 双击复位</div></div><aside class="cad3d-side">
      <div class="cad3d-card"><h3>体量参数</h3><label class="cad-field"><span>墙体/基底高度（mm）</span><input id="cad3dWall" class="input" type="number" min="200" step="100" value="${Number(st.wall_height) || 3000}"></label><div class="cad-grid2"><label class="cad-field"><span>屋顶</span><select id="cad3dRoof" class="input"><option value="auto" ${st.roof === 'auto' ? 'selected' : ''}>自动坡屋顶</option><option value="none" ${st.roof === 'none' ? 'selected' : ''}>不生成</option></select></label><label class="cad-field"><span>楼板</span><select id="cad3dSlab" class="input"><option value="auto" ${st.slab === 'auto' ? 'selected' : ''}>生成楼板</option><option value="none" ${st.slab === 'none' ? 'selected' : ''}>不生成</option></select></label></div><div class="cad-btn-row"><button type="button" class="btn primary sm" id="cad3dRegen">${ico('refresh', 13)} 重新生成</button><button type="button" class="btn sm" id="cad3dReset">复位视角</button></div></div>
      <div class="cad3d-card"><h3>模型统计</h3><div class="cad3d-stats"><span><b>${s.triangles || 0}</b> 三角面</span><span><b>${s.walls || 0}</b> 墙</span><span><b>${s.columns || 0}</b> 柱</span><span><b>${s.massing || 0}</b> 基底体量</span><span><b>${s.roofs || 0}</b> 屋顶</span><span><b>${s.doors || 0}</b> 门 / <b>${s.windows || 0}</b> 窗</span></div><div class="cad3d-bbox">包围盒：${(s.bbox || []).map(v => Number(v).toFixed(0)).join(' × ')}</div></div>
      <div class="cad3d-card"><h3>导出三维模型</h3><div class="cad-btn-row"><button type="button" class="btn sm" data-export3d="gltf">glTF 2.0</button><button type="button" class="btn sm" data-export3d="obj">OBJ</button><button type="button" class="btn sm" data-export3d="stl">STL</button></div><div id="cad3dExportMsg" class="cad-hint">导出到应用 exports/model3d 目录；可导入 Blender / FreeCAD / 浏览器三维查看器继续深化。</div></div>
      <div class="cad-hint">${escC(s.note || '')} 二维图纸上的 A-WALL / A-COLS / A-DOOR / A-WINDOW / A-ROOF / A-SLAB / A-FOOTPRINT 图层按语义挤出。</div>
      <div class="cad-tb-runrow"><button type="button" class="btn" id="cad3dClose">关闭</button></div></aside></div>`;
    requestAnimationFrame(() => { bind3dCanvas(); draw3d(); });
  }
  function bind3dCanvas() {
    const cv = $c('#cad3dCanvas'); if (!cv || cv.dataset.bound) return; cv.dataset.bound = '1';
    const st = C.model3d;
    cv.addEventListener('pointerdown', e => { st.dragging = { x: e.clientX, y: e.clientY }; try { cv.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); });
    cv.addEventListener('pointermove', e => { if (!st.dragging) return; const dx = e.clientX - st.dragging.x, dy = e.clientY - st.dragging.y; st.dragging = { x: e.clientX, y: e.clientY }; st.yaw += dx * 0.45; st.pitch = Math.max(-75, Math.min(85, st.pitch + dy * 0.35)); draw3d(); });
    cv.addEventListener('pointerup', () => { st.dragging = null; });
    cv.addEventListener('pointercancel', () => { st.dragging = null; });
    cv.addEventListener('dblclick', () => { st.yaw = 35; st.pitch = 26; st.zoom = 1; draw3d(); });
    cv.addEventListener('wheel', e => { e.preventDefault(); st.zoom = Math.max(0.2, Math.min(6, st.zoom * Math.exp(-e.deltaY * 0.0012))); draw3d(); }, { passive: false });
  }
  function draw3d() {
    const cv = $c('#cad3dCanvas'), st = C.model3d; if (!cv || !st.data) return;
    const host = cv.parentElement, r = host.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, r.width), h = Math.max(180, r.height); cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#18262d'); bg.addColorStop(1, '#0e171c'); ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const bb = st.data.stats.bbox; const cx = (bb[0] + bb[3]) / 2, cy = (bb[1] + bb[4]) / 2, cz = (bb[2] + bb[5]) / 2;
    const maxDim = Math.max(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2], 1), base = Math.min(w, h) * 0.72 / maxDim * st.zoom;
    const yaw = st.yaw * Math.PI / 180, pitch = st.pitch * Math.PI / 180, cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const project = p => { const dx = p[0] - cx, dy = p[1] - cy, dz = p[2] - cz; const x1 = dx * cyw - dy * syw, y1 = dx * syw + dy * cyw; return { x: w / 2 + x1 * base, y: h * 0.57 - (dz * cp - y1 * sp) * base, depth: y1 * cp + dz * sp }; };
    const tris = [];
    for (const m of st.data.meshes || []) {
      const col = hexRgb(m.color);
      for (const f of m.faces || []) { const vs = f.map(i => m.vertices[i]); if (vs.length !== 3) continue; const p = vs.map(project); const a = vs[0], b = vs[1], c = vs[2]; const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]]; let nx = u[1]*v[2]-u[2]*v[1], ny = u[2]*v[0]-u[0]*v[2], nz = u[0]*v[1]-u[1]*v[0]; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl; const lit = 0.42 + 0.58 * Math.abs(nx * -0.35 + ny * -0.55 + nz * 0.76); tris.push({ p, depth: (p[0].depth + p[1].depth + p[2].depth) / 3, fill: `rgb(${Math.round(col[0]*lit)},${Math.round(col[1]*lit)},${Math.round(col[2]*lit)})` }); }
    }
    tris.sort((a, b) => b.depth - a.depth);
    for (const t of tris) { ctx.beginPath(); ctx.moveTo(t.p[0].x, t.p[0].y); ctx.lineTo(t.p[1].x, t.p[1].y); ctx.lineTo(t.p[2].x, t.p[2].y); ctx.closePath(); ctx.fillStyle = t.fill; ctx.fill(); ctx.strokeStyle = 'rgba(12,22,26,.25)'; ctx.lineWidth = .5; ctx.stroke(); }
    ctx.fillStyle = 'rgba(225,240,234,.55)'; ctx.font = '10px "Segoe UI",sans-serif'; ctx.fillText(`${st.data.meshes.length} meshes · ${tris.length} tris · yaw ${Math.round(st.yaw)}° pitch ${Math.round(st.pitch)}°`, 12, h - 12);
  }
  async function load3dModel() {
    if (!C.doc) return; const st = C.model3d; st.loading = true; st.error = ''; paint3dModal();
    try { const q = `?wall_height=${encodeURIComponent(st.wall_height)}&roof=${encodeURIComponent(st.roof)}&slab=${encodeURIComponent(st.slab)}`; st.data = await api(`/api/cad/docs/${C.doc.id}/model3d${q}`); }
    catch (err) { st.error = err.message || String(err); }
    st.loading = false; paint3dModal();
  }
  async function open3dViewer() {
    if (!C.doc) { toast('请先打开或生成一份图纸', 'error'); return; }
    const st = C.model3d; st.error = ''; st.data = null;
    showModal(`${modalHead('3D MASSING VIEWER', '三维建筑体量预览', '把 A-WALL / A-COLS / A-DOOR / A-WINDOW / A-ROOF / A-SLAB / A-FOOTPRINT 图层挤出为可旋转查看的 3D 体量，并导出 glTF / OBJ / STL。')}<div class="modal-body cad3d-body" id="cad3dRoot"><div class="mob6-loading"><span class="spinner"></span> 正在重建三维模型…</div></div>`, 'mob6-modal cad3d-modal');
    const root = $c('#cad3dRoot');
    root.addEventListener('click', async e => {
      if (e.target.closest('#cad3dClose')) { closeModal(); return; }
      if (e.target.closest('#cad3dReset')) { st.yaw = 35; st.pitch = 26; st.zoom = 1; draw3d(); return; }
      if (e.target.closest('#cad3dRegen')) { st.wall_height = Math.max(200, Number($c('#cad3dWall')?.value) || 3000); st.roof = $c('#cad3dRoof')?.value || 'auto'; st.slab = $c('#cad3dSlab')?.value || 'auto'; await load3dModel(); return; }
      const exp = e.target.closest('[data-export3d]');
      if (exp) { const msg = $c('#cad3dExportMsg'); if (msg) msg.textContent = '正在导出 ' + exp.dataset.export3d.toUpperCase() + '…'; try { const res = await api(`/api/cad/docs/${C.doc.id}/model3d/export`, { method: 'POST', body: { format: exp.dataset.export3d, options: { wall_height: st.wall_height, roof: st.roof, slab: st.slab } } }); if (msg) { msg.innerHTML = `已导出 ${fmtBytes(res.bytes)} → <span class="mono">${escC(res.output)}</span> <button type="button" class="btn xs" data-3d-reveal="${escC(res.output)}">定位</button>`; } toast('三维模型已导出为 ' + exp.dataset.export3d.toUpperCase(), 'ok', 3600); } catch (err) { if (msg) msg.textContent = err.message || String(err); else fail(err); } return; }
      const rev = e.target.closest('[data-3d-reveal]'); if (rev) { revealPath(rev.dataset['3dReveal']); return; }
    });
    await load3dModel();
  }

  /* ───────────── 手机/桌面点击测量 → DXF + 3D ───────────── */
  function paintMeasureModal() {
    const root = $c('#cadMeasureRoot'), m = C.measure; if (!root) return;
    root.innerHTML = `<div class="cad-measure-layout"><div class="cad-measure-stagebox"><canvas id="cadMeasureCanvas" width="900" height="520"></canvas><div class="cad-measure-hint">在照片上依次点击墙体/轮廓角点（≥3 点自动闭合）。前两点的实际距离作为标尺。</div></div><aside class="cad-measure-side"><div class="cad-measure-card"><h3>现场照片</h3><label class="btn sm cad-wide cad-file-label">${ico('image', 14)} 选择 / 拍摄照片<input id="cadMeasureFile" type="file" accept="image/*" capture="environment"></label><div class="cad-hint">手机端可直接调用相机（capture=environment）；桌面端选择现场照片。无照片时可直接在画布上点击虚拟坐标测量。</div></div><div class="cad-measure-card"><h3>标尺与高度</h3><label class="cad-field"><span>前两点已知距离（mm）</span><input id="cadMeasureKnown" class="input" type="number" min="1" step="100" value="${Number(m.known) || 4000}"></label><label class="cad-field"><span>三维墙体高度（mm）</span><input id="cadMeasureHeight" class="input" type="number" min="200" step="100" value="${Number(m.height) || 2800}"></label></div><div class="cad-measure-card"><h3>点击测量</h3><div class="cad-measure-count"><b>${m.points.length}</b> 个点 <span>${m.points.length >= 3 ? '闭合轮廓 → 可生成 3D 体量' : '至少 2 点计算长度，3 点以上计算面积'}</span></div><div class="cad-btn-row"><button type="button" class="btn sm" id="cadMeasureUndo" ${m.points.length ? '' : 'disabled'}>${ico('undo', 13)} 撤销一点</button><button type="button" class="btn sm" id="cadMeasureClear" ${m.points.length ? '' : 'disabled'}>清空</button></div><div class="cad-tb-runrow"><button type="button" class="btn primary" id="cadMeasureRun" ${m.points.length >= 2 ? '' : 'disabled'}>${ico('export', 15)} 生成二维图纸</button><button type="button" class="btn teal" id="cadMeasureRun3d" ${m.points.length >= 2 ? '' : 'disabled'}>${ico('layers', 15)} 生成并查看 3D</button></div>${m.error ? `<div class="mob6-error">${ico('info', 15)} ${escC(m.error)}</div>` : ''}</div><div class="hint">A-FOOTPRINT 闭合轮廓按墙高挤成体量；前两点距离除以它们的像素距离得到 mm/px，其余点自动按同一比例换算。测量为人工标尺估算，施工前请复核。</div></aside></div>`;
    requestAnimationFrame(() => { bindMeasureCanvas(); drawMeasureCanvas(); });
  }
  function measureView() {
    const m = C.measure, nw = Math.max(1, m.natural[0]), nh = Math.max(1, m.natural[1]); const s = Math.min(900 / nw, 520 / nh) * 0.94; return { s, ox: (900 - nw * s) / 2, oy: (520 - nh * s) / 2 };
  }
  function drawMeasureCanvas() {
    const m = C.measure, cv = $c('#cadMeasureCanvas'); if (!cv) return; const ctx = cv.getContext('2d'), v = measureView(); m.view = v;
    ctx.fillStyle = '#101a20'; ctx.fillRect(0, 0, 900, 520);
    if (m.img) { try { ctx.drawImage(m.img, v.ox, v.oy, m.natural[0] * v.s, m.natural[1] * v.s); } catch (_) {} }
    else { ctx.fillStyle = '#15232b'; for (let x = 0; x < 900; x += 45) { ctx.fillRect(x, 0, 1, 520); ctx.fillRect(0, x, 900, 1); } ctx.fillStyle = 'rgba(225,240,234,.5)'; ctx.font = '18px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('选择现场照片，或直接在这里点击虚拟测点（前两点距离 = 标尺）', 450, 248); ctx.textAlign = 'left'; }
    if (m.points.length) {
      const P = p => [v.ox + p[0] * v.s, v.oy + p[1] * v.s];
      ctx.strokeStyle = '#ffb45a'; ctx.lineWidth = 2.2; ctx.beginPath(); m.points.forEach((p, i) => { const [x, y] = P(p); if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); if (m.points.length >= 3) ctx.lineTo(...P(m.points[0])); ctx.stroke();
      if (m.points.length >= 3) { ctx.save(); ctx.setLineDash([7, 5]); ctx.strokeStyle = 'rgba(255,180,90,.55)'; ctx.beginPath(); const a = P(m.points[m.points.length - 1]), b = P(m.points[0]); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore(); }
      m.points.forEach((p, i) => { const [x, y] = P(p); ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fillStyle = i === 0 ? '#e85d42' : '#27a189'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.fillText(String(i + 1), x + 10, y - 8); });
      if (m.points.length >= 2) { const a = P(m.points[0]), b = P(m.points[1]); ctx.setLineDash([4, 4]); ctx.strokeStyle = '#f5c06f'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = '#ffe0a8'; ctx.font = '12px sans-serif'; ctx.fillText('标尺', (a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2 - 6); }
    }
  }
  function bindMeasureCanvas() {
    const cv = $c('#cadMeasureCanvas'), m = C.measure; if (!cv || cv.dataset.bound) return; cv.dataset.bound = '1';
    cv.addEventListener('click', e => { if (!m.view) return; const r = cv.getBoundingClientRect(); const cx = (e.clientX - r.left) * (cv.width / r.width), cy = (e.clientY - r.top) * (cv.height / r.height); const x = (cx - m.view.ox) / m.view.s, y = (cy - m.view.oy) / m.view.s; if (x < 0 || y < 0 || x > m.natural[0] || y > m.natural[1]) return; m.points.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]); m.error = ''; paintMeasureModal(); });
  }
  async function runMeasure(and3d) {
    const m = C.measure; m.error = '';
    if (m.points.length < 2) { m.error = '至少点击 2 个点'; paintMeasureModal(); return; }
    const known = Number($c('#cadMeasureKnown')?.value) || m.known, height = Number($c('#cadMeasureHeight')?.value) || m.height; m.known = known; m.height = height;
    const p1 = m.points[0], p2 = m.points[1], kp = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]); if (kp < 1e-6) { m.error = '前两点太近，无法标定'; paintMeasureModal(); return; }
    try {
      const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, '');
      const res = await withBusy('正在把现场点击点换算为毫米并生成 CAD 图纸…', () => api('/api/cad/vision/mobile', { method: 'POST', body: { points: m.points, options: { known_distance_mm: known, known_pixels: kp, image_height: m.natural[1], wall_height: height }, title: '现场测量-' + stamp } }));
      applyScene(res.document, { fit: true }); closeModal();
      toast(`现场测量已生成：周长 ${Number(res.measure.perimeter_m).toFixed(2)} m，面积 ${Number(res.measure.area_m2).toFixed(2)} m²，已创建可挤出建筑基底`, 'ok', 5600);
      if (and3d) setTimeout(() => open3dViewer(), 220);
    } catch (err) { m.error = err.message || String(err); paintMeasureModal(); }
  }
  function openMeasureModal() {
    C.measure = { points: [], img: null, natural: [800, 450], view: null, known: 4000, height: 2800, result: null, error: '', _url: '' };
    showModal(`${modalHead('FIELD MEASURE', '现场点击测量 → 二维 / 三维图纸', '手机拍照或选择现场照片，在照片上点击轮廓角点，以前两点真实距离作标尺，自动换算 mm 并生成 DXF 与三维体量。')}<div class="modal-body cad-measure-body" id="cadMeasureRoot"></div>`, 'mob6-modal cad-measure-modal');
    const root = $c('#cadMeasureRoot');
    root.addEventListener('click', e => { const m = C.measure; if (e.target.closest('#cadMeasureUndo')) { m.points.pop(); paintMeasureModal(); return; } if (e.target.closest('#cadMeasureClear')) { m.points = []; paintMeasureModal(); return; } if (e.target.closest('#cadMeasureRun')) { runMeasure(false); return; } if (e.target.closest('#cadMeasureRun3d')) { runMeasure(true); } });
    root.addEventListener('input', e => { if (e.target.id === 'cadMeasureKnown') C.measure.known = Number(e.target.value) || 0; else if (e.target.id === 'cadMeasureHeight') C.measure.height = Number(e.target.value) || 0; });
    root.addEventListener('change', e => { if (e.target.id !== 'cadMeasureFile') return; const f = e.target.files && e.target.files[0]; if (!f) return; const m = C.measure; const url = URL.createObjectURL(f); const img = new Image(); img.onload = () => { if (m._url) URL.revokeObjectURL(m._url); m._url = url; m.img = img; m.natural = [img.naturalWidth || img.width || 800, img.naturalHeight || img.height || 450]; m.points = []; m.error = ''; paintMeasureModal(); }; img.onerror = () => { m.error = '照片读取失败'; paintMeasureModal(); }; img.src = url; });
    paintMeasureModal();
  }

  /* ───────────── 建筑 CLI：识图 / 清单 / 比对 ───────────── */
  function paintJzPanel() {
    const root = $c('#cadJzRoot'); if (!root) return; const cli = C.cli;
    if (!C.doc) { root.innerHTML = `<div class="cad-muted">请先打开 CAD 图纸。</div>`; return; }
    const docs = (C.docs || []).filter(d => d.id !== C.doc.id);
    const t = cli.takeoff, c = cli.compare;
    const takeoffHtml = t ? `<div class="cad-cli-result"><div class="cad-stat-main"><b>${t.summary.entityCount}</b><span>实体 · ${t.summary.layerCount} 图层 · 总长 ${Number(t.summary.totalLengthM).toFixed(2)} m · 闭合面积 ${Number(t.summary.totalClosedAreaM2).toFixed(2)} m²</span></div><div class="mob6-table-wrap"><table class="suite-table mob6-table"><thead><tr><th>图层</th><th>实体</th><th>线长 m</th><th>闭合面积 m²</th><th>块引用</th></tr></thead><tbody>${(t.summary.layers || []).slice(0, 16).map(l => `<tr><td><b>${escC(l.layer)}</b></td><td>${l.entities || 0}</td><td>${Number(l.lengthM || 0).toFixed(2)}</td><td>${Number(l.closedAreaM2 || 0).toFixed(2)}</td><td>${l.blockRefs || 0}</td></tr>`).join('')}</tbody></table></div><div class="cad-cli-files">${(t.files || []).map(f => `<span>${escC(f)}</span>`).join('')}</div><div class="cad-hint">输出：${escC(t.output_dir)}</div><button type="button" class="btn sm" data-cad-jz-reveal="${escC(t.output_dir)}">${ico('folder', 13)} 打开输出目录</button></div>` : '';
    const cmpHtml = c ? `<div class="cad-cli-result"><div class="cad-cli-delta"><span class="ok">新增实体 <b>${c.summary.geometry.added_entities}</b></span><span class="fail">删除实体 <b>${c.summary.geometry.removed_entities}</b></span><span>相同签名 <b>${c.summary.geometry.same_signatures}</b></span></div>${c.summary.boq && c.summary.boq.available ? `<div class="mob6-table-wrap"><table class="suite-table mob6-table"><thead><tr><th>工程量指标</th><th>当前</th><th>对比版</th><th>变化</th></tr></thead><tbody>${Object.keys(c.summary.boq.delta || {}).map(k => `<tr><td><b>${escC(k)}</b></td><td>${escC((c.summary.boq.a || {})[k])}</td><td>${escC((c.summary.boq.b || {})[k])}</td><td class="${Number(c.summary.boq.delta[k]) ? 'good' : ''}">${Number(c.summary.boq.delta[k]) >= 0 ? '+' : ''}${escC(c.summary.boq.delta[k])}</td></tr>`).join('')}</tbody></table></div>` : `<div class="cad-hint">清单比对未运行：${escC(c.summary.boq && c.summary.boq.error || '建筑 CLI 不可用')}</div>`}<div class="cad-cli-files">${(c.summary.geometry.added_by_type_layer || []).slice(0, 5).map(x => `<span>+ ${escC(x.signature)} × ${x.count}</span>`).join('')}${(c.summary.geometry.removed_by_type_layer || []).slice(0, 5).map(x => `<span>− ${escC(x.signature)} × ${x.count}</span>`).join('')}</div><div class="cad-btn-row"><button type="button" class="btn sm" data-cad-jz-reveal="${escC(c.report_md)}">${ico('file', 13)} 查看 Markdown 报告</button><button type="button" class="btn sm" data-cad-jz-reveal="${escC(c.output_dir)}">${ico('folder', 13)} 打开比对目录</button></div></div>` : '';
    root.innerHTML = `<div class="cad-cli-grid"><section class="cad-cli-card"><div class="cad-card-head"><h3>识图 / 读图 / 工程量清单</h3></div><div class="cad-cli-body"><p class="cad-tb-hint">把当前 DXF 交给建筑工程 CLI 的 <code>jz dxf</code> 识图链路：统计图层、实体类型、线长、闭合面积、块引用、文字标注，并生成 JSON / CSV 清单。</p><div class="cad-btn-row"><button type="button" class="btn primary" id="cadJzTakeoff">${ico('scan', 15)} 开始识图并生成清单</button></div>${takeoffHtml}</div></section><section class="cad-cli-card"><div class="cad-card-head"><h3>版本比对 / 工程量变化</h3></div><div class="cad-cli-body"><p class="cad-tb-hint">对比当前图纸与另一份 CAD 会话（或 DXF 路径）：实体签名级增删 + 建筑 CLI 工程量差异。</p><label class="cad-field"><span>对比图纸（已打开 CAD 会话）</span><select id="cadJzOtherSel" class="input">${docs.length ? `<option value="">选择对比图纸…</option>${docs.map(d => `<option value="${escC(d.id)}" ${cli.other === d.id ? 'selected' : ''}>${escC(d.title)} · v${d.revision}</option>`).join('')}` : '<option value="">没有其他 CAD 会话</option>'}</select></label><label class="cad-field"><span>或输入其他 DXF 完整路径</span><input id="cadJzOtherPath" class="input mono" placeholder="例如 D:\\项目\\旧版.dxf" value="${escC(cli.otherPath || '')}"></label><div class="cad-btn-row"><button type="button" class="btn primary" id="cadJzCompare">${ico('compare', 15)} 开始比对</button></div>${cmpHtml}</div></section></div>${cli.error ? `<div class="mob6-error">${ico('info', 15)} ${escC(cli.error)}</div>` : ''}`;
  }
  async function openJzPanel() {
    if (!C.doc) { toast('请先打开一份 CAD 图纸', 'error'); return; }
    C.cli.error = '';
    showModal(`${modalHead('BUILDING CLI BRIDGE', '建筑 CLI：识图 · 清单 · 比对', '融入建筑工程 CLI 的 DXF 识图/读图/清单生成和版本对量能力；输出 JSON / CSV / Markdown 报告，保存在本机导出目录。')}<div class="modal-body cad-cli-body" id="cadJzRoot"></div>`, 'mob6-modal cad-jz-modal');
    const root = $c('#cadJzRoot');
    root.addEventListener('click', async e => {
      if (e.target.closest('#cadJzTakeoff')) { C.cli.error = ''; try { C.cli.takeoff = await withBusy('正在调用建筑 CLI 识图并生成清单…', () => api(`/api/cad/docs/${C.doc.id}/jz/takeoff`, { method: 'POST', body: {} })); } catch (err) { C.cli.error = err.message || String(err); } paintJzPanel(); return; }
      if (e.target.closest('#cadJzCompare')) { C.cli.error = ''; const other = $c('#cadJzOtherSel')?.value || ''; const otherPath = String($c('#cadJzOtherPath')?.value || '').trim(); C.cli.other = other; C.cli.otherPath = otherPath; if (!other && !otherPath) { C.cli.error = '请选择一个对比 CAD 会话或输入 DXF 路径'; paintJzPanel(); return; } try { C.cli.compare = await withBusy('正在比对实体与工程量…', () => api(`/api/cad/docs/${C.doc.id}/jz/compare`, { method: 'POST', body: other ? { other_id: other } : { other_path: otherPath } })); } catch (err) { C.cli.error = err.message || String(err); } paintJzPanel(); return; }
      const rev = e.target.closest('[data-cad-jz-reveal]'); if (rev) { if (rev.dataset.cadJzReveal) revealPath(rev.dataset.cadJzReveal); }
    });
    paintJzPanel();
  }

  /* ───────────── batch plot modal ───────────── */
  async function openBatch() {
    C.batch.result = null; C.batch.error = ''; C.batch.labels = C.batch.labels || {};
    try {
      const opts = await api('/api/cad/plot/options'); C.batch.opts = opts;
      C.batch.paper = C.batch.paper || opts.defaults.paper; C.batch.orientation = C.batch.orientation || 'auto'; C.batch.layouts = C.batch.layouts || 'model';
    } catch (_) { C.batch.opts = { papers: ['A4', 'A3', 'A2', 'A1', 'LETTER'], layout_modes: [{ id: 'model', label: '模型空间' }, { id: 'all', label: '模型空间 + 所有布局' }, { id: 'papers', label: '仅图纸布局' }] }; }
    showModal(`${modalHead('CAD BATCH PLOT', 'CAD 批量出图 / 打印', '一次添加多份 DXF / DWG，按统一纸张与方向输出矢量 PDF，并可合并为一份打印总集。')}<div class="modal-body mob6-body" id="cadBatchRoot"></div>`, 'mob6-modal cad-batch-modal');
    $c('#cadBatchRoot').addEventListener('click', onBatchClick);
    $c('#cadBatchRoot').addEventListener('change', onBatchChange);
    $c('#cadBatchRoot').addEventListener('input', onBatchInput);
    paintBatch();
  }
  function onBatchClick(e) {
    const t = e.target;
    if (t.closest('#cadBatchAddCurrent')) { if (!C.doc || !C.doc.working) { toast('先打开一份 CAD 图纸', 'error'); return; } C.batch.labels = C.batch.labels || {}; C.batch.labels[C.doc.working] = C.doc.title; C.batch.inputs = Array.from(new Set([...C.batch.inputs, C.doc.working])); paintBatch(); return; }
    if (t.closest('#cadBatchClear')) { C.batch.inputs = []; C.batch.labels = {}; C.batch.result = null; paintBatch(); return; }
    if (t.closest('#cadBatchRun')) { runCadBatch(); return; }
    const rev = t.closest('[data-cad-reveal]'); if (rev) { if (rev.dataset.cadReveal) revealPath(rev.dataset.cadReveal); return; }
    if (t.closest('#cadBatchOpenPdf')) {
      const path = C.batch.result && C.batch.result.merged; if (!path) return;
      api('/api/docs/open', { method: 'POST', body: { path } }).then(res => { const doc = res.document; putDoc(doc); closeModal(); switchTab('read'); adoptDoc(doc); toast('合并出图 PDF 已打开，可点顶部「打印」交给本机打印机', 'ok', 5200); }).catch(fail); return;
    }
  }
  function onBatchChange(e) {
    const t = e.target, b = C.batch;
    if (t.id === 'cadBatchFileInput') { const files = t.files; t.value = ''; uploadCadFiles(files, true); return; }
    if (t.id === 'cadBatchPaper') b.paper = t.value; else if (t.id === 'cadBatchOrientation') b.orientation = t.value;
    else if (t.id === 'cadBatchLayouts') b.layouts = t.value; else if (t.id === 'cadBatchColored') b.colored = !!t.checked; else if (t.id === 'cadBatchMerge') b.merge = !!t.checked;
  }
  function onBatchInput(e) {
    const t = e.target, b = C.batch;
    if (t.id === 'cadBatchInputs') b.inputs = t.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    else if (t.id === 'cadBatchOut') b.outDir = t.value; else if (t.id === 'cadBatchMargin') b.margin = Number(t.value) || 8;
  }
  function paintBatch() {
    const root = $c('#cadBatchRoot'); if (!root) return; const b = C.batch, opts = b.opts || { papers: ['A4', 'A3', 'A2', 'A1', 'LETTER'], layout_modes: [{ id: 'model', label: '模型空间' }, { id: 'all', label: '模型空间 + 所有布局' }, { id: 'papers', label: '仅图纸布局' }] };
    const r = b.result;
    const resultHtml = r ? `<section class="mob6-result"><div class="mob6-result-head"><div><span class="mob6-kicker">CAD PLOT REPORT</span><h3>${escC(r.job_id)}</h3></div><div class="mob6-stats"><span class="ok">${r.succeeded} 成功</span><span class="${r.failed ? 'fail' : ''}">${r.failed} 失败</span><span>${Number(r.seconds || 0).toFixed(2)} 秒</span></div><button type="button" class="btn sm" data-cad-reveal="${escC(r.output_dir)}">${ico('folder', 14)} 输出目录</button></div><div class="mob6-table-wrap"><table class="suite-table mob6-table"><thead><tr><th style="width:34px"></th><th>图纸与结果</th><th>页数</th><th>纸张</th><th>操作</th></tr></thead><tbody>${(r.results || []).map(x => `<tr class="${x.ok ? 'ok' : 'fail'}"><td>${x.ok ? '✓' : '×'}</td><td><b>${escC(x.input_name)}</b>${x.ok ? `<span class="mob6-path">${escC(x.output)}</span>` : `<span class="mob6-err">${escC(x.error || '')}</span>`}</td><td>${x.ok ? x.pages : '—'}</td><td>${x.ok ? escC(x.paper) : '—'}</td><td><button type="button" class="btn xs" data-cad-reveal="${escC(x.output || r.output_dir)}" ${x.output ? '' : 'disabled'}>定位</button></td></tr>`).join('')}</tbody></table></div>${r.merged ? `<div class="cad-merged"><b>${ico('merge', 15)} 合并打印总集：</b><span class="mob6-path">${escC(r.merged)}</span><button type="button" class="btn sm" data-cad-reveal="${escC(r.merged)}">定位</button><button type="button" class="btn sm primary" id="cadBatchOpenPdf">${ico('print', 14)} 打开合并 PDF 供打印</button></div>` : ''}</section>` : '';
    root.innerHTML = `<div class="mob6-section"><div class="mob6-section-title"><span>01</span><h3>图纸队列</h3><div class="mob6-section-actions"><button type="button" class="btn xs" id="cadBatchAddCurrent" ${C.doc && C.doc.working ? '' : 'disabled'}>添加当前图纸</button><label class="btn xs mob6-file-btn">${ico('upload', 13)} 添加本地 DXF / DWG<input type="file" id="cadBatchFileInput" multiple accept=".dxf,.dwg"></label><button type="button" class="btn xs danger" id="cadBatchClear" ${b.inputs.length ? '' : 'disabled'}>清空</button></div></div><textarea id="cadBatchInputs" class="input mono mob6-inputs" rows="4" spellcheck="false" placeholder="每行一个 DXF / DWG 的完整路径；或点击「添加本地 DXF / DWG」自动上传暂存。">${escC(b.inputs.join('\n'))}</textarea></div>
      <div class="mob6-section"><div class="mob6-section-title"><span>02</span><h3>统一出图设置</h3></div><div class="cad-batch-grid"><label class="mob6-field"><span>纸张</span><select id="cadBatchPaper" class="input">${(opts.papers || []).map(p => `<option value="${p}" ${b.paper === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label><label class="mob6-field"><span>方向</span><select id="cadBatchOrientation" class="input">${[['auto', '自动'], ['landscape', '横向'], ['portrait', '纵向']].map(([v, l]) => `<option value="${v}" ${b.orientation === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="mob6-field"><span>出图范围</span><select id="cadBatchLayouts" class="input">${(opts.layout_modes || []).map(x => `<option value="${x.id}" ${b.layouts === x.id ? 'selected' : ''}>${escC(x.label)}</option>`).join('')}</select></label><label class="mob6-field"><span>页边距 mm</span><input id="cadBatchMargin" class="input" type="number" min="0" max="60" value="${Number(b.margin) || 8}"></label></div><div class="cad-batch-checks"><label class="mob6-check"><input type="checkbox" id="cadBatchColored" ${b.colored ? 'checked' : ''}><span>保留图层颜色（关闭为黑白出图）</span></label><label class="mob6-check"><input type="checkbox" id="cadBatchMerge" ${b.merge ? 'checked' : ''}><span>把所有成功图纸合并为一份打印总集 PDF</span></label></div><label class="mob6-field"><span>输出目录（留空 = 导出目录 / cad-batch / 作业号）</span><input id="cadBatchOut" class="input mono" value="${escC(b.outDir || '')}" placeholder="例如 D:\\出图\\项目A"></label></div>
      ${b.error ? `<div class="mob6-error">${ico('info', 15)} ${escC(b.error)}</div>` : ''}
      <div class="mob6-runrow"><button type="button" class="btn primary lg" id="cadBatchRun" ${b.inputs.length ? '' : 'disabled'}>${ico('print', 17)} 批量出图（${b.inputs.length} 份图纸）</button><span class="mob6-runhint">DXF / DWG 通过 ezdxf + PyMuPDF 矢量后端输出 PDF；每份图纸独立校验，单份失败不阻断其他；合并 PDF 可直接在墨衡 PDF 打印中心打印。</span></div>${resultHtml}`;
    void root.scrollHeight;
  }
  async function runCadBatch() {
    const b = C.batch; if (!b.inputs.length) { toast('请先添加 DXF / DWG 图纸', 'error'); return; }
    b.error = ''; const payload = { inputs: b.inputs, labels: b.labels || {}, out_dir: b.outDir.trim() || null, options: { paper: b.paper, orientation: b.orientation, margin_mm: Number(b.margin) || 8, colored: !!b.colored, layouts: b.layouts, merge: !!b.merge, lineweight_scaling: 1.0 } };
    try {
      const res = await withBusy(`正在批量出图（${b.inputs.length} 份图纸）…`, () => api('/api/cad/plot/run', { method: 'POST', body: payload }));
      b.result = res; paintBatch(); toast(`CAD 出图完成：${res.succeeded}/${res.total} 成功${res.failed ? `，${res.failed} 失败` : ''}`, res.failed ? 'error' : 'ok', 5200);
    } catch (err) { b.error = err.message || String(err); paintBatch(); }
  }

  /* ───────────── public render ───────────── */
  function render() {
    const el = $c('#view-cad'); if (!el) return;
    if (!C.built) build();
    if (!C.catalog && !C.loading) loadMeta();
    paintAll();
  }
  window.MohCAD = { render, openBatch, openToolbox, open3dViewer, openMeasureModal, openJzPanel, _state: C, openPath: openCadPath, uploadFiles: uploadCadFiles, applyScene };
  document.addEventListener('DOMContentLoaded', () => { if (state.tab === 'cad') render(); });
})();
