/* 墨衡 PDF 6.4 · CAD 办公输出层：一键工程量清单 / Excel导入比对 / 设计说明及表格 */
(() => {
  'use strict';
  const $o = s => document.querySelector(s);
  const escO = s => esc(String(s ?? ''));
  const O = { boq: null, compare: null, notes: null, error: '', help: false, project: '' };
  function docState() { return window.MohCAD && window.MohCAD._state ? window.MohCAD._state : null; }
  function projectName() {
    const c = docState(); const raw = $o('#cadOfficeProject') ? $o('#cadOfficeProject').value : O.project;
    return String(raw || (c && c.doc && c.doc.title) || '未命名项目').replace(/\.(dxf|dwg)$/i, '').trim() || '未命名项目';
  }
  function paint() {
    const root = $o('#cadOfficeRoot'), c = docState(); if (!root) return;
    if (!c || !c.doc) { root.innerHTML = `<div class="cad-muted">请先打开一份 CAD 图纸。</div>`; return; }
    const b = O.boq, cmp = O.compare, notes = O.notes;
    const boqHtml = b ? `<div class="co-result"><div class="co-stats"><span><b>${b.summary.item_count}</b> 清单项</span><span><b>${b.summary.layer_count}</b> 图层</span><span>${escO(b.engine)}</span></div><div class="co-table-wrap"><table class="suite-table co-table"><thead><tr><th>项目名称</th><th>来源图层</th><th>单位</th><th>图纸工程量</th><th>计量方式</th><th>综合单价</th></tr></thead><tbody>${(b.items || []).slice(0, 40).map(x => `<tr><td><b>${escO(x.name)}</b></td><td>${escO(x.spec)}</td><td>${escO(x.unit)}</td><td class="num">${Number(x.quantity).toFixed(4).replace(/\.?0+$/, '')}</td><td>${escO(x.measure_basis)}</td><td>${x.unit_price ?? '—'}</td></tr>`).join('')}</tbody></table></div><div class="co-path-row"><span class="co-ok">✓ Excel 已生成</span><span class="co-path">${escO(b.xlsx_path)}</span><button type="button" class="btn sm" data-cad-office-reveal="${escO(b.xlsx_path)}">定位表格</button><button type="button" class="btn sm" data-cad-office-reveal="${escO(b.output_dir)}">打开文件夹</button></div></div>` : '';
    const cmpHtml = cmp ? `<div class="co-result"><div class="co-stats"><span class="ok"><b>${cmp.summary.matched}</b> 已匹配 / ${cmp.summary.item_count} 项</span>${Object.entries(cmp.summary.status_counts || {}).map(([k, v]) => `<span class="${k === '一致' ? 'ok' : k === '未匹配' || k === '单位不一致' ? 'warn' : 'delta'}">${escO(k)} ${v}</span>`).join('')}<span>金额差异合计 <b>${cmp.summary.total_diff_amount ?? '—'}</b></span></div><div class="co-table-wrap"><table class="suite-table co-table"><thead><tr><th>清单项目</th><th>来源图层</th><th>单位</th><th>导入清单量</th><th>图纸量</th><th>差异（图纸-清单）</th><th>差异率%</th><th>综合单价</th><th>金额差异</th><th>状态</th></tr></thead><tbody>${(cmp.rows || []).slice(0, 80).map(x => `<tr><td><b>${escO(x.name)}</b></td><td>${escO(x.source_layers)}</td><td>${escO(x.unit)}</td><td class="num">${x.import_qty}</td><td class="num">${x.drawing_qty ?? '—'}</td><td class="num">${x.diff === null ? '—' : (x.diff > 0 ? '+' : '') + x.diff}</td><td class="num">${x.diff_pct === null ? '—' : x.diff_pct}</td><td class="num">${x.unit_price ?? '—'}</td><td class="num">${x.diff_amount === null ? '—' : x.diff_amount}</td><td><span class="co-badge ${x.status === '一致' ? 'ok' : x.status === '未匹配' || x.status === '单位不一致' ? 'warn' : 'delta'}">${escO(x.status)}</span></td></tr>`).join('')}</tbody></table></div><div class="co-path-row"><span class="co-ok">✓ 对比结果已生成</span><span class="co-path">${escO(cmp.export && cmp.export.xlsx_path || '')}</span><button type="button" class="btn sm" data-cad-office-reveal="${escO(cmp.export && cmp.export.xlsx_path || '')}">定位对比表格</button></div></div>` : '';
    const notesHtml = notes ? `<div class="co-result"><div class="co-stats"><span class="ok">✓ 设计说明及表格已生成</span><span><b>${notes.item_count}</b> 项工程量</span></div><div class="co-path-row"><span class="co-label">Word 设计说明</span><span class="co-path">${escO(notes.docx_path)}</span><button type="button" class="btn sm" data-cad-office-reveal="${escO(notes.docx_path)}">定位文档</button></div><div class="co-path-row"><span class="co-label">配套 Excel 清单</span><span class="co-path">${escO(notes.xlsx_path)}</span><button type="button" class="btn sm" data-cad-office-reveal="${escO(notes.xlsx_path)}">定位表格</button></div></div>` : '';
    root.innerHTML = `<div class="co-top"><label class="co-project"><span>项目名称</span><input id="cadOfficeProject" class="input" value="${escO(O.project || projectName())}" maxlength="120"></label><div class="co-docinfo"><b>${escO(c.doc.title)}</b><span>${c.doc.source_format.toUpperCase()} · v${c.doc.revision} · 修改都会落在工作副本</span></div></div>
      <div class="co-actions"><button type="button" class="btn primary" id="cadBoqExport">${ico('export', 16)} 一键出工程量清单（Excel）</button><label class="btn teal co-file-btn">${ico('upload', 16)} 导入清单并对比<input id="cadBoqImportFile" type="file" accept=".xlsx,.xlsm,.xls,.csv,.json"></label><button type="button" class="btn" id="cadDesignNotes">${ico('file', 16)} 一键导出设计说明及表格（Word）</button><button type="button" class="btn" id="cadOfficeHelp">${ico('info', 15)} ${O.help ? '收起' : '查看'} Excel 导入说明</button></div>
      ${O.error ? `<div class="mob6-error">${ico('info', 15)} ${escO(O.error)}</div>` : ''}
      ${O.help ? `<div class="co-help"><h3>Excel 表格导入说明</h3><ol><li><b>一键出清单</b>：生成标准 Excel 工作簿；「工程量清单」为主表，「导入说明」「汇总」「图层明细」随附。</li><li><b>修改清单</b>：在「工程量清单」中改 <b>图纸工程量（F列）</b>、<b>综合单价（H列）</b> 或备注；建议保留 <b>项目名称、规格/来源图层、单位、计量方式</b> 四列用于正确匹配。</li><li><b>导入对比</b>：点击「导入清单并对比」，选择修改后的 <code>.xlsx / .xlsm / .csv / .json</code>；程序自动计算 <b>差异 = 图纸量 − 导入清单量</b>、差异率与金额差异，并输出对比 Excel。</li><li><b>无匹配项</b>：来源图层在图纸中不存在且名称无法匹配时显示「未匹配」；单位口径不同时显示「单位不一致」，不会强行相减。</li><li><b>字体不变形</b>：Excel 使用 Microsoft YaHei 固定字号/列宽/自动换行，Word 表格使用宋体 9pt、固定列宽且禁止行跨页；保持原字体与列宽即可稳定版式。</li><li><b>口径提醒</b>：图纸工程量按图层几何统计（线长 m、闭合面积 m²、块/闭合区域数量），作为图示量参考；正式清单按计价规范、构造做法和项目特征复核。</li></ol></div>` : ''}
      ${boqHtml}${cmpHtml}${notesHtml}
      ${!boqHtml && !cmpHtml && !notesHtml ? `<div class="co-empty">${ico('file', 28)}<p>点击上方按钮生成清单、导入清单对比图纸差异，或一键导出设计说明及表格。</p></div>` : ''}
      <div class="co-footer"><span>表格输出到应用 <code>exports/cad-boq</code> 与 <code>exports/design-notes</code> 目录</span><button type="button" class="btn sm" id="cadOfficeClose">关闭</button></div>`;
    const imp = $o('#cadBoqImportFile');
    if (imp) imp.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; window.__mohLastImport = f ? { name: f.name, size: f.size, type: f.type, isFile: typeof File !== 'undefined' && f instanceof File } : null; if (f) runCompare(f); });
  }
  async function runExport() {
    const c = docState(); if (!c || !c.doc) return; O.error = '';
    try { O.boq = await withBusy('正在计算工程量并生成 Excel 清单…', () => api(`/api/cad/docs/${c.doc.id}/boq/export`, { method: 'POST', body: { project_name: projectName() } })); O.compare = null; O.notes = null; paint(); toast('工程量清单 Excel 已生成', 'ok', 3600); }
    catch (err) { O.error = err.message || String(err); paint(); }
  }
  async function runCompare(file) {
    const c = docState(); if (!c || !c.doc || !file) return; O.error = '';
    try {
      O.compare = await withBusy('正在读取清单并比较图纸差异…', async () => {
        const up = await api(`/api/uploads?name=${encodeURIComponent(file.name || '清单.xlsx')}`, { method: 'POST', raw: file });
        return api(`/api/cad/docs/${c.doc.id}/boq/compare`, { method: 'POST', body: { path: up.path, project_name: projectName() } });
      });
      O.boq = null; O.notes = null; paint(); toast(`清单对比完成：${O.compare.summary.matched}/${O.compare.summary.item_count} 项已匹配`, 'ok', 4200);
    } catch (err) { window.__mohImportError = String(err && err.stack || err); O.error = err.message || String(err); paint(); }
    finally { const el = $o('#cadBoqImportFile'); if (el) el.value = ''; }
  }
  async function runNotes() {
    const c = docState(); if (!c || !c.doc) return; O.error = '';
    try { O.notes = await withBusy('正在生成设计说明及工程量表格…', () => api(`/api/cad/docs/${c.doc.id}/design-notes`, { method: 'POST', body: { project_name: projectName() } })); O.boq = null; O.compare = null; paint(); toast('设计说明及表格 Word 已生成', 'ok', 3600); }
    catch (err) { O.error = err.message || String(err); paint(); }
  }
  function open() {
    const c = docState(); if (!c || !c.doc) { toast('请先打开一份 CAD 图纸', 'error'); return; }
    O.boq = null; O.compare = null; O.notes = null; O.error = ''; O.help = false; O.project = String(c.doc.title || '').replace(/\.(dxf|dwg)$/i, '');
    showModal(`${modalHead('CAD BOQ & DESIGN NOTES', '清单 · 表格 · 设计说明', '一键生成工程量清单 Excel，导入 Excel/CSV/JSON 清单与图纸量对比，导出设计说明及表格 Word。')}<div class="modal-body cad-office-body" id="cadOfficeRoot"></div>`, 'mob6-modal cad-office-modal');
    const root = $o('#cadOfficeRoot');
    root.addEventListener('click', async e => {
      if (e.target.closest('#cadBoqExport')) { runExport(); return; }
      if (e.target.closest('#cadDesignNotes')) { runNotes(); return; }
      if (e.target.closest('#cadOfficeHelp')) { O.project = projectName(); O.help = !O.help; paint(); return; }
      if (e.target.closest('#cadOfficeClose')) { closeModal(); return; }
      const rev = e.target.closest('[data-cad-office-reveal]'); if (rev) { if (rev.dataset.cadOfficeReveal) revealPath(rev.dataset.cadOfficeReveal); }
    });
    root.addEventListener('input', e => { if (e.target.id === 'cadOfficeProject') O.project = e.target.value; });
    paint();
  }
  window.MohCADOffice = { open, _state: O };
})();
