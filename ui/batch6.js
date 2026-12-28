/* 墨衡 PDF 6.0 · 批量处理中心（压缩 / 版本归档 / PDF-A / OCR） */
(() => {
  'use strict';
  const $b = s => document.querySelector(s);
  const escB = s => esc(String(s ?? ''));
  const B = {
    opts: null, jobs: [], action: 'compress', profile: 'balanced', target_percent: 60,
    version: '1.7', compress: true, engine: 'auto', lang: 'chi_sim+eng', dpi: 220, pages: '',
    inputs: [], out_dir: '', result: null, error: '', busy: false,
  };

  function toolAvailable(id) { const t = B.opts && B.opts.tools && B.opts.tools[id]; return !!(t && t.available); }
  function toolChip(id, label) {
    const t = B.opts && B.opts.tools && B.opts.tools[id] || {};
    const ok = !!t.available;
    return `<span class="mob6-chip ${ok ? 'ok' : 'off'}" title="${escB(t.version || t.path || '')}"><i></i>${escB(label)} <b>${ok ? escB((t.version || '').split(' ').slice(0, 2).join(' ') || '就绪') : '未检测到'}</b></span>`;
  }
  function actionLabel(id) { return ((B.opts && B.opts.actions || []).find(x => x.id === id) || {}).label || id; }

  function actionCards() {
    const icons = { compress: 'layers', 'pdf-version': 'save', pdfa: 'shield', ocr: 'scan' };
    return (B.opts.actions || []).map((a, i) => `<button type="button" class="mob6-action ${B.action === a.id ? 'active' : ''}" data-b6-action="${escB(a.id)}"><span class="mob6-action-no">0${i + 1}</span>${ico(icons[a.id] || 'file', 19)}<b>${escB(a.label)}</b><small>${escB(a.description)}</small></button>`).join('');
  }

  function optionsHtml() {
    if (!B.opts) return '';
    if (B.action === 'compress') {
      const p = (B.opts.profiles || []).find(x => x.id === B.profile) || {};
      return `<div class="mob6-opt-grid"><label class="mob6-field"><span>压缩方案</span><select id="b6Profile" class="input">${(B.opts.profiles || []).map(x => `<option value="${escB(x.id)}" ${B.profile === x.id ? 'selected' : ''}>${escB(x.label)}${x.lossless ? ' · 无损' : ' · 有损'}</option>`).join('')}</select></label>${B.profile === 'target' ? `<label class="mob6-field"><span>目标体积（原文件的 %）</span><input id="b6Target" class="input" type="number" min="1" max="95" value="${Number(B.target_percent) || 60}"></label>` : ''}</div><p class="mob6-note">${ico('info', 14)} ${escB(p.description || '')}${B.profile !== 'lossless' ? ' 有损方案使用 Ghostscript 重编码图像；输出前逐页校验文字、页数、链接与批注/表单数量，原始文件保持不变。' : ''}</p>`;
    }
    if (B.action === 'pdf-version') {
      return `<div class="mob6-opt-grid"><label class="mob6-field"><span>目标 PDF 版本</span><select id="b6Version" class="input">${['1.4', '1.5', '1.6', '1.7', '2.0'].map(v => `<option value="${v}" ${B.version === v ? 'selected' : ''}>PDF ${v}</option>`).join('')}</select></label></div><label class="mob6-check"><input id="b6VersionCompress" type="checkbox" ${B.compress ? 'checked' : ''}><span>压缩内容流（无损重写；旧版本和原件保持不变）</span></label>`;
    }
    if (B.action === 'pdfa') {
      const ok = toolAvailable('ghostscript');
      return `<p class="mob6-note ${ok ? '' : 'warn'}">${ico(ok ? 'check' : 'info', 14)} ${ok ? '将使用本机 Ghostscript 生成 PDF/A-2b 副本，并嵌入 sRGB 输出意图与 XMP 标识。' : '未检测到 Ghostscript。请将 gs 放入 app/vendor/tools/gs，或设置 MOHPDF_GS。'}</p>`;
    }
    if (B.action === 'ocr') {
      const tess = toolAvailable('tesseract'), win = !!B.opts.tools && B.opts.tools.tesseract !== undefined && /win/i.test(navigator.platform);
      return `<div class="mob6-opt-grid"><label class="mob6-field"><span>OCR 引擎</span><select id="b6Engine" class="input"><option value="auto" ${B.engine === 'auto' ? 'selected' : ''}>自动（优先 Tesseract）</option><option value="tesseract" ${B.engine === 'tesseract' ? 'selected' : ''} ${tess ? '' : 'disabled'}>Tesseract</option><option value="windows" ${B.engine === 'windows' ? 'selected' : ''} ${win ? '' : 'disabled'}>Windows.Media.Ocr</option></select></label><label class="mob6-field"><span>识别语言</span><select id="b6Lang" class="input">${['chi_sim+eng', 'eng', 'chi_sim', 'chi_tra+eng', 'jpn+eng', 'kor+eng'].map(v => `<option value="${v}" ${B.lang === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label class="mob6-field"><span>页面范围（留空 = 全部）</span><input id="b6Pages" class="input" value="${escB(B.pages)}" placeholder="例如 1-3,5"></label><label class="mob6-field"><span>渲染 DPI</span><input id="b6Dpi" class="input" type="number" min="120" max="400" value="${Number(B.dpi) || 220}"></label></div><p class="mob6-note">${ico('shield', 14)} 只添加不可见文字层，保留原始扫描图；所有识别都在本机完成。Windows OCR 仅 Windows 可用。</p>`;
    }
    return '';
  }

  function resultHtml() {
    const r = B.result;
    if (!r) return '';
    const rows = (r.results || []).map(x => {
      const pct = x.saved_percent != null ? `-${Number(x.saved_percent).toFixed(2)}%` : '—';
      const detail = x.ok ? (x.output ? `<span class="mob6-path" title="${escB(x.output)}">${escB(x.output)}</span>` : `<span class="muted">${escB(x.message || '未产生新文件（原文件保持不变）')}</span>`) : `<span class="mob6-err">${escB(x.error || '处理失败')}</span>`;
      return `<tr class="${x.ok ? 'ok' : 'fail'}"><td>${x.ok ? '✓' : '×'}</td><td><b>${escB(x.input_name || '')}</b>${detail}</td><td>${x.ok ? fmtBytes(x.bytes_before) : '—'}</td><td>${x.ok ? fmtBytes(x.bytes_after) : '—'}</td><td class="${x.ok && Number(x.saved_percent) > 0 ? 'good' : ''}">${x.ok ? pct : '—'}</td><td><button type="button" class="btn xs" data-b6-reveal="${escB(x.output || r.output_dir)}" ${x.output || r.output_dir ? '' : 'disabled'}>定位</button></td></tr>`;
    }).join('');
    return `<section class="mob6-result"><div class="mob6-result-head"><div><span class="mob6-kicker">JOB REPORT</span><h3>作业 ${escB(r.job_id)}</h3></div><div class="mob6-stats"><span class="ok">${r.succeeded} 成功</span><span class="${r.failed ? 'fail' : ''}">${r.failed} 失败</span><span>${Number(r.seconds || 0).toFixed(2)} 秒</span>${r.saved_bytes ? `<span class="good">已节省 ${fmtBytes(r.saved_bytes)}</span>` : ''}</div><button type="button" class="btn sm" data-b6-reveal="${escB(r.output_dir)}">${ico('folder', 14)} 打开输出目录</button></div><div class="mob6-table-wrap"><table class="suite-table mob6-table"><thead><tr><th style="width:34px"></th><th>文件与结果</th><th style="width:86px">处理前</th><th style="width:86px">处理后</th><th style="width:78px">体积</th><th style="width:64px">操作</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  function historyHtml() {
    if (!B.jobs || !B.jobs.length) return '<div class="mob6-empty">还没有批处理记录。完成一次作业后，报告会自动保存在导出目录。</div>';
    return `<div class="mob6-history">${B.jobs.slice(0, 6).map(j => `<div class="mob6-job"><div><b>${escB(j.job_id || '')}</b><small>${escB(String(j.created_at || '').replace('T', ' '))} · ${escB(actionLabel(j.action))} · ${j.succeeded}/${j.total} 成功 · ${Number(j.seconds || 0).toFixed(1)} 秒</small></div><div class="mob6-job-actions"><button type="button" class="btn xs" data-b6-reveal="${escB(j.output_dir || '')}">${ico('folder', 12)} 定位</button></div></div>`).join('')}</div>`;
  }

  function paint() {
    const root = $b('#mob6Root');
    if (!root) return;
    if (!B.opts) { root.innerHTML = `<div class="mob6-loading"><span class="spinner"></span> 正在读取工具与批处理能力…</div>`; return; }
    const count = B.inputs.length;
    root.innerHTML = `
      <div class="mob6-toolbar">${toolChip('ghostscript', 'Ghostscript')}${toolChip('tesseract', 'Tesseract')}<span class="mob6-toolbar-hint">${ico('shield', 14)} 全程本机处理 · 输入文件保持只读</span></div>
      <section class="mob6-section"><div class="mob6-section-title"><span>01</span><h3>选择处理动作</h3><small>一条管线，多个文件；单项失败不阻断其他文件。</small></div><div class="mob6-actions">${actionCards()}</div></section>
      <section class="mob6-section"><div class="mob6-section-title"><span>02</span><h3>${escB(actionLabel(B.action))} 选项</h3></div>${optionsHtml()}</section>
      <section class="mob6-section"><div class="mob6-section-title"><span>03</span><h3>待处理 PDF <b class="mob6-count">${count}</b></h3><div class="mob6-section-actions"><button type="button" class="btn xs" id="b6AddCurrent" ${state.doc && state.doc.working ? '' : 'disabled'}>添加当前文档</button><label class="btn xs mob6-file-btn">${ico('upload', 13)} 添加本地 PDF<input type="file" id="b6FileInput" multiple accept=".pdf"></label><button type="button" class="btn xs danger" id="b6Clear" ${count ? '' : 'disabled'}>清空</button></div></div>
        <textarea id="b6Inputs" class="input mono mob6-inputs" rows="4" placeholder="每行一个 PDF 的完整路径；或点击「添加本地 PDF」自动上传（本地暂存副本）。" spellcheck="false">${escB(B.inputs.join('\n'))}</textarea>
        <div class="mob6-out-row"><label class="mob6-field"><span>输出目录（留空 = 自动写入导出目录 / batch / 作业号）</span><input id="b6OutDir" class="input mono" value="${escB(B.out_dir)}" placeholder="例如 D:\\文档\\批处理结果"></label></div>
      </section>
      ${B.error ? `<div class="mob6-error">${ico('info', 15)} ${escB(B.error)}</div>` : ''}
      <div class="mob6-runrow"><button type="button" class="btn primary lg" id="b6Run" ${count && !B.busy ? '' : 'disabled'}>${ico('spark', 17)} 开始批处理（${count} 个 PDF）</button><span class="mob6-runhint">处理结果为独立副本，不覆盖来源文件。批量版本归档、PDF/A 与 OCR 始终另存；压缩无更小候选时会保留原文件并如实标记。</span></div>
      ${resultHtml()}
      <section class="mob6-history-wrap"><div class="mob6-section-title"><h3>最近作业</h3><small>报告与结果文件可再次定位。</small></div>${historyHtml()}</section>`;
  }

  async function refreshJobs() {
    try { const r = await api('/api/batch/jobs?limit=8'); B.jobs = r.jobs || []; } catch (_) { B.jobs = []; }
  }

  async function uploadB6(files) {
    const list = Array.from(files || []).filter(f => /\.pdf$/i.test(f.name || '') && f.size > 0);
    if (!list.length) { toast('请选择 PDF 文件', 'error'); return; }
    const paths = [];
    await withBusy(`正在添加 ${list.length} 个 PDF…`, async () => {
      for (const f of list) {
        const up = await api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f });
        paths.push(up.path);
      }
    });
    B.inputs = Array.from(new Set([...B.inputs, ...paths]));
    paint();
  }

  async function runBatch6() {
    const inputs = B.inputs.map(x => String(x || '').trim()).filter(Boolean);
    if (!inputs.length) { toast('请先添加至少一个 PDF 文件', 'error'); return; }
    const action = B.action, options = {};
    if (action === 'compress') {
      options.profile = B.profile;
      if (B.profile === 'target') options.target_percent = Math.max(1, Math.min(95, Number(B.target_percent) || 60));
    } else if (action === 'pdf-version') {
      options.version = B.version; options.compress = !!B.compress;
    } else if (action === 'ocr') {
      options.engine = B.engine; options.lang = B.lang; options.dpi = Math.max(120, Math.min(400, Number(B.dpi) || 220));
      if (String(B.pages || '').trim()) options.pages = String(B.pages).trim();
    }
    B.busy = true; B.error = ''; paint();
    try {
      const res = await withBusy(`正在批处理 ${inputs.length} 个 PDF（${actionLabel(action)}）…`, () => api('/api/batch/run', { method: 'POST', body: { action, inputs, out_dir: String(B.out_dir || '').trim() || null, options } }));
      B.result = res;
      await refreshJobs();
      B.busy = false; paint();
      toast(`批处理完成：${res.succeeded}/${res.total} 成功${res.failed ? `，${res.failed} 个失败` : ''}`, res.failed ? 'error' : 'ok', 5200);
    } catch (err) {
      B.busy = false; B.error = err && err.message ? err.message : String(err); paint();
    }
  }

  function onRootClick(e) {
    const act = e.target.closest('[data-b6-action]');
    if (act) { B.action = act.dataset.b6Action; B.error = ''; B.result = null; paint(); return; }
    const reveal = e.target.closest('[data-b6-reveal]');
    if (reveal) { if (reveal.dataset.b6Reveal) revealPath(reveal.dataset.b6Reveal); return; }
    if (e.target.closest('#b6AddCurrent')) {
      if (state.doc && state.doc.working) { B.inputs = Array.from(new Set([...B.inputs, state.doc.working])); paint(); }
      return;
    }
    if (e.target.closest('#b6Clear')) { B.inputs = []; B.result = null; B.error = ''; paint(); return; }
    if (e.target.closest('#b6Run')) { runBatch6(); return; }
  }
  function onRootChange(e) {
    const id = e.target.id;
    if (id === 'b6FileInput') { const files = e.target.files; e.target.value = ''; uploadB6(files); return; }
    if (id === 'b6Profile') { B.profile = e.target.value; B.result = null; paint(); return; }
    if (id === 'b6Version') { B.version = e.target.value; return; }
    if (id === 'b6VersionCompress') { B.compress = !!e.target.checked; return; }
    if (id === 'b6Engine') { B.engine = e.target.value; return; }
    if (id === 'b6Lang') { B.lang = e.target.value; return; }
  }
  function onRootInput(e) {
    const id = e.target.id;
    if (id === 'b6Inputs') { B.inputs = e.target.value.split(/\r?\n/).map(x => x.trim()).filter(Boolean); const c = $b('.mob6-count'); if (c) c.textContent = String(B.inputs.length); const run = $b('#b6Run'); if (run) { run.disabled = !B.inputs.length || B.busy; run.innerHTML = `${ico('spark', 17)} 开始批处理（${B.inputs.length} 个 PDF）`; } }
    else if (id === 'b6Target') B.target_percent = Number(e.target.value) || 60;
    else if (id === 'b6Pages') B.pages = e.target.value;
    else if (id === 'b6Dpi') B.dpi = Number(e.target.value) || 220;
    else if (id === 'b6OutDir') B.out_dir = e.target.value;
  }

  async function open() {
    closeModal();
    B.result = null; B.error = ''; B.busy = false;
    showModal(`${modalHead('BATCH STUDIO', '批量处理中心', '多个 PDF，一条本机管线：压缩、版本归档、PDF/A-2b 与 OCR 均可独立另存并生成作业报告。')}<div class="modal-body mob6-body" id="mob6Root"><div class="mob6-loading"><span class="spinner"></span> 正在读取工具与批处理能力…</div></div>`, 'mob6-modal');
    const root = $b('#mob6Root');
    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
    root.addEventListener('input', onRootInput);
    try {
      const [opts] = await Promise.all([api('/api/batch/options'), refreshJobs()]);
      B.opts = opts;
      paint();
    } catch (err) { B.error = err && err.message ? err.message : String(err); paint(); }
  }

  window.MohBatch6 = { open, _state: B, run: runBatch6, paint };
  const onReady = () => {
    document.addEventListener('click', e => {
      const t = e.target.closest && e.target.closest('[data-action="batch-center-open"], [data-batch6-open]');
      if (t) { e.preventDefault(); e.stopImmediatePropagation(); open(); }
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady); else onReady();
})();
