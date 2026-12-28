/* 墨衡 5.1 · 编辑审校与 AI 智编独立模块
 * 后端：backend/editorial.py（253 条 edit-template-cli 规则 + 5 条文档体例规则）
 *       backend/ai.py（本机模型扫描 + 远程 OpenAI 兼容 API）
 * 本模块不修改 PDF 业务状态；修订稿与模型输出由用户确认后复制或另存。
 */
(() => {
  'use strict';
  const ed = {
    sub: 'review', source: 'doc', sourceTouched: false, ebookId: '', text: '', review: null, loading: false, error: '', autoStarted: false, reviewSeq: 0,
    filterLevel: 'all', filterCat: 'all', query: '', ruleCatalog: null, lastFix: null, lastReport: '',
    aiLoaded: false, aiLoading: false, aiScan: null, aiScanning: false, aiDraft: null, aiStatus: null,
    aiText: '', aiTask: 'polish', aiInstruction: '', aiOutput: '', aiMeta: null, aiError: '', aiRunning: false,
    aiTestMsg: '', aiTestOk: null, aiPrefillTried: false, aiLocalModels: [],
  };
  const TASK_FALLBACK = [['polish', '润色文稿'], ['summary', '提炼摘要'], ['proofread', '审读意见'], ['expand', '扩写内容'], ['continue', '续写后文'], ['titles', '标题建议'], ['custom', '自定义指令']];
  const LEVEL_LABEL = { error: '差错', warn: '疑误', info: '提示' };
  const $e = (s) => document.querySelector(s);
  const escAttr = (s) => esc(String(s ?? ''));
  const ebookList = () => (window.MohExt && MohExt._state && Array.isArray(MohExt._state.books) ? MohExt._state.books : []);
  const currentEbook = () => ebookList().find(b => b.id === ed.ebookId) || ebookList()[0] || null;

  function ensureEbooks() {
    const ext = window.MohExt && MohExt._state;
    if (!ext || ext.books !== null || ext._edRequested) return;
    ext._edRequested = true;
    if (MohExt.loadLibrary) MohExt.loadLibrary().then(() => { ext._edRequested = false; if (state.tab === 'editorial') render(); }).catch(() => { ext._edRequested = false; });
  }

  function normalizeSource() {
    if (!ed.sourceTouched) ed.source = state.doc ? 'doc' : (ebookList().length ? 'ebook' : 'text');
    if (ed.source === 'doc' && !state.doc) ed.source = ebookList().length ? 'ebook' : 'text';
    if (ed.source === 'ebook' && !ebookList().length) ed.source = state.doc ? 'doc' : 'text';
    if (ed.source === 'ebook' && !currentEbook()) ed.source = state.doc ? 'doc' : 'text';
    if (ed.source === 'doc' && state.doc) {
      if (ed.review && ed.review.source && ed.review.source.doc_id && ed.review.source.doc_id !== state.doc.id) { /* old result stays visible with source chip */ }
    }
  }

  function payloadFor(kind) {
    if (kind === 'doc') {
      if (!state.doc) throw new Error('当前没有打开的 PDF 文档');
      return { doc_id: state.doc.id };
    }
    if (kind === 'ebook') {
      const b = currentEbook();
      if (!b) throw new Error('书架里还没有电子书，请先把 EPUB / MOBI / AZW3 等拖入书库');
      ed.ebookId = b.id;
      return { ebook_id: b.id };
    }
    if (!ed.text.trim()) throw new Error('请先粘贴需要审校的文本');
    return { text: ed.text, title: '粘贴文本' };
  }

  async function runReview() {
    if (ed.loading) return;
    let payload;
    try { payload = payloadFor(ed.source); } catch (err) { toast(err.message, 'error'); return; }
    const seq = ++ed.reviewSeq;
    ed.loading = true; ed.error = ''; ed.autoStarted = true; render();
    try {
      const res = await api('/api/editorial/review', { method: 'POST', body: payload });
      if (seq !== ed.reviewSeq) return;
      ed.review = res; ed.filterLevel = 'all'; ed.filterCat = 'all'; ed.query = '';
    }
    catch (err) { if (seq !== ed.reviewSeq) return; ed.error = err.message || String(err); ed.review = null; }
    finally { if (seq === ed.reviewSeq) { ed.loading = false; if (state.tab === 'editorial') render(); } }
  }

  function switchSource(source) {
    if (source === 'doc' && !state.doc) return toast('请先打开一份 PDF 文档', 'error');
    if (source === 'ebook' && !ebookList().length) return toast('请先把 EPUB / MOBI 等电子书导入书库', 'error');
    ed.source = source; ed.sourceTouched = true; ed.review = null; ed.error = ''; ed.autoStarted = false;
    ed.reviewSeq = (ed.reviewSeq || 0) + 1; ed.loading = false;
    if (source === 'ebook' && !ed.ebookId) { const b = currentEbook(); if (b) ed.ebookId = b.id; }
    render();
    if (source === 'doc' || source === 'ebook') setTimeout(() => { if (!ed.review && !ed.loading && state.tab === 'editorial') runReview(); }, 60);
  }

  async function fixCurrent() {
    if (!ed.review) return;
    let payload; try { payload = payloadFor(ed.source); } catch (err) { toast(err.message, 'error'); return; }
    try {
      const res = await withBusy('正在按规则生成安全修订稿…', () => api('/api/editorial/fix', { method: 'POST', body: payload }));
      ed.lastFix = res;
      showModal(`${modalHead('SAFE REVISION', '安全修订稿 · 已应用 ' + res.applied + ' 处', '只自动处理确定性错词、规范术语、全半角与部分标点空格；原 PDF 工作副本保持不变。修订稿可复制到文本编辑器继续人工终审。')}
        <div class="modal-body"><div class="ed-fix-summary"><span>修订前 ${res.after ? res.after.issues : '—'} 处 → 修订后 ${res.after ? res.after.issues : '—'} 处</span><span class="pill ok">${res.after ? esc(res.after.verdict) : ''}</span><span class="muted">${res.after ? esc(res.after.summary) : ''}</span></div>
        ${res.changes && res.changes.length ? `<div class="ed-fix-changes">${res.changes.slice(0, 60).map(c => `<div class="ed-fix-change"><span class="ed-rule-id">${esc(c.id)}</span><span class="muted">${esc(c.loc || '')}</span><b>${esc(c.before)}</b><span>→</span><b>${esc(c.after)}</b></div>`).join('')}${res.changes.length > 60 ? `<small class="muted">另有 ${res.changes.length - 60} 处改动未展开</small>` : ''}</div>` : '<div class="ed-empty small">没有可自动修订的条目，请查看审校问题清单。</div>'}
        <textarea id="edFixPreview" class="ed-fix-preview" readonly>${esc(res.fixed_text)}</textarea></div>
        <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">关闭</button><button type="button" class="btn primary" data-ed="copy-fix">${ico('copy', 14)} 复制修订稿</button></div>`, 'wide');
    } catch (err) { fail(err); }
  }

  async function saveReport() {
    let payload; try { payload = payloadFor(ed.source); } catch (err) { toast(err.message, 'error'); return; }
    try {
      const res = await withBusy('正在生成审校报告…', () => api('/api/editorial/report', { method: 'POST', body: payload }));
      ed.lastReport = res.file || '';
      toast('审校报告已保存到：' + res.file, 'ok', 6000);
      render();
    } catch (err) { fail(err); }
  }

  async function copySummary() {
    if (!ed.review) return;
    const r = ed.review;
    const lines = [r.summary, `来源：${r.source_label} · ${r.title}`, `规则库：${r.rule_count} 条 tpl 规则 + 5 条文档体例检查`];
    (r.rows || []).slice(0, 20).forEach((it, i) => lines.push(`${i + 1}. [${it.level_zh}] ${it.id} ${it.title}${it.match ? ' · 「' + it.match.slice(0, 30) + '」' : ''} → ${it.suggest || it.hint}`));
    await copyText(lines.join('\n'), '审校摘要');
  }

  async function showRules() {
    try { if (!ed.ruleCatalog) ed.ruleCatalog = await api('/api/editorial/rules'); }
    catch (err) { fail(err); return; }
    const c = ed.ruleCatalog;
    showModal(`${modalHead('EDITORIAL RULES', '编辑审校规则库', `来自 ${c.source} · ${c.count} 条 tpl 规则全部可执行，另含 5 条文档体例检查（D01–D05）。`)}
      <div class="modal-body"><div class="ed-rules-meta"><span class="pill ok">${c.count} 条规则</span><span class="pill">${c.categories.length} 个类别</span><span class="pill">${c.standards.length} 项标准 / 规范</span></div>
      <div class="ed-rule-search"><input id="edRuleSearch" class="input" placeholder="搜索规则标题、编号或关键词，例如：标点、异形词、GB/T 7714" autocomplete="off"></div>
      <div id="edRuleList" class="ed-rule-list"></div></div>
      <div class="modal-actions"><button type="button" class="btn" data-action="modal-close">关闭</button></div>`, 'wide');
    paintRuleList('');
  }

  function paintRuleList(needle) {
    const host = $e('#edRuleList'); if (!host || !ed.ruleCatalog) return;
    const q = String(needle || '').trim().toLowerCase();
    const rows = (ed.ruleCatalog.rules || []).filter(r => !q || [r.id, r.title, r.hint, r.catZh, r.std].join(' ').toLowerCase().includes(q));
    host.innerHTML = rows.length ? rows.map(r => `<div class="ed-rule-row"><span class="ed-rule-lv ${esc(r.level)}">${esc(LEVEL_LABEL[r.level] || r.level)}</span><span class="ed-rule-id">${esc(r.id)}</span><div><b>${esc(r.title)}</b><small>${esc(r.hint || '')}</small><span>${esc(r.catZh)} · ${esc(r.std)} · ${r.engine === 'function' ? '函数规则' : '正则规则'}</span></div></div>`).join('') : '<div class="ed-empty small">没有匹配的规则，换个关键词试试。</div>';
    const meta = host.parentElement && host.parentElement.querySelector('.ed-rule-search');
    if (meta) meta.dataset.count = String(rows.length);
  }

  // ── AI 配置 ─────────────────────────────────────────────────
  function copyDraft(settings) {
    const s = settings || {};
    return {
      mode: s.mode === 'remote' ? 'remote' : 'local',
      local: { base_url: (s.local && s.local.base_url) || '', model: (s.local && s.local.model) || '' },
      remote: { preset: (s.remote && s.remote.preset) || 'deepseek', base_url: (s.remote && s.remote.base_url) || '', model: (s.remote && s.remote.model) || '', api_key: '', has_key: !!(s.remote && s.remote.has_key), key_hint: (s.remote && s.remote.key_hint) || '' },
    };
  }
  function applyAiStatus(st, keepKey = false) {
    ed.aiStatus = st;
    const next = copyDraft(st.settings);
    if (keepKey && ed.aiDraft && ed.aiDraft.remote && ed.aiDraft.remote.api_key) next.remote.api_key = ed.aiDraft.remote.api_key;
    ed.aiDraft = next;
  }
  async function loadAI() {
    if (ed.aiLoaded || ed.aiLoading) return;
    ed.aiLoading = true;
    try { applyAiStatus(await api('/api/ai/status')); ed.aiLoaded = true; }
    catch (err) { ed.aiError = err.message || String(err); }
    finally { ed.aiLoading = false; if (state.tab === 'editorial' && ed.sub === 'ai') { render(); if (!ed.aiScan && ed.aiLoaded) scanAI(true); } }
  }
  async function scanAI(silent = false) {
    if (ed.aiScanning) return;
    ed.aiScanning = true; if (!silent) { ed.aiTestMsg = ''; if (state.tab === 'editorial') render(); }
    try {
      const res = await api('/api/ai/scan', { method: 'POST', body: {} });
      ed.aiScan = res.endpoints || [];
      const online = ed.aiScan.filter(x => x.online && (x.models || []).length);
      if (ed.aiDraft) {
        const cur = online.find(x => x.base_url === ed.aiDraft.local.base_url) || online[0];
        if (cur && (!ed.aiDraft.local.base_url || !online.some(x => x.base_url === ed.aiDraft.local.base_url))) {
          ed.aiDraft.local.base_url = cur.base_url;
          if (!ed.aiDraft.local.model || !cur.models.some(m => m.id === ed.aiDraft.local.model)) ed.aiDraft.local.model = window.MohAI_pickModel(cur.models);
        }
      }
      if (!silent) ed.aiTestMsg = online.length ? `发现 ${online.length} 个在线本机端点。` : '没有发现在线本机端点，请确认 Strata / Ollama / LM Studio 已启动。';
      ed.aiTestOk = online.length > 0;
    } catch (err) { if (!silent) { ed.aiTestMsg = err.message || String(err); ed.aiTestOk = false; } }
    finally { ed.aiScanning = false; if (state.tab === 'editorial' && ed.sub === 'ai') render(); }
  }
  window.MohAI_pickModel = (models) => {
    const ids = (models || []).map(m => m.id);
    for (const p of ['qwen4-35b-a3b-compact', 'inkling-2-mini-sq-10']) if (ids.includes(p)) return p;
    return ids.find(x => !/embed|rerank/i.test(x)) || ids[0] || '';
  };
  function localEndpoint() {
    const list = ed.aiScan || [];
    if (!list.length) return null;
    return list.find(x => x.base_url === (ed.aiDraft && ed.aiDraft.local.base_url)) || list.find(x => x.online) || list[0];
  }
  function localModels() {
    const ep = localEndpoint();
    return ep && ep.models ? ep.models : [];
  }
  function aiConfigPayload() {
    const d = ed.aiDraft || copyDraft({});
    return { mode: d.mode, local: { base_url: d.local.base_url, model: d.local.model }, remote: { preset: d.remote.preset, base_url: d.remote.base_url, model: d.remote.model, api_key: d.remote.api_key || '' } };
  }
  async function saveAI(silent = false, renderAfter = true) {
    try {
      const res = await api('/api/ai/settings', { method: 'POST', body: aiConfigPayload() });
      applyAiStatus(res, false);
      if (!silent) toast('模型设置已保存到本机；API Key 不回显、不进入日志', 'ok');
      if (!silent && renderAfter && state.tab === 'editorial') render();
      return true;
    } catch (err) { if (!silent) fail(err); else throw err; return false; }
  }
  async function testAI() {
    if (!ed.aiDraft) return;
    ed.aiTestMsg = '正在检查模型连接…'; ed.aiTestOk = null; render();
    try {
      await saveAI(true, false);
      const d = ed.aiDraft;
      const body = d.mode === 'local' ? { provider: 'local', base_url: d.local.base_url, model: d.local.model } : { provider: 'remote', preset: d.remote.preset, base_url: d.remote.base_url, model: d.remote.model };
      const res = await api('/api/ai/test', { method: 'POST', body });
      ed.aiTestMsg = `连接成功 · ${res.provider === 'local' ? '本机' : '远程'} ${res.base_url} · ${(res.models || []).length} 个模型`; ed.aiTestOk = true;
      if (res.provider === 'local' && res.base_url) { if (!ed.aiScan) ed.aiScan = []; const ex = ed.aiScan.find(x => x.base_url === res.base_url); if (ex) ex.models = res.models; else ed.aiScan.unshift({ base_url: res.base_url, online: true, models: res.models || [] }); }
    } catch (err) { ed.aiTestMsg = err.message || String(err); ed.aiTestOk = false; }
    if (state.tab === 'editorial') render();
  }
  async function extractAISource(kind, silent = false) {
    let payload;
    try { payload = payloadFor(kind); } catch (err) { if (!silent) toast(err.message, 'error'); return false; }
    payload.limit = 16000;
    try {
      const res = await api('/api/editorial/extract', { method: 'POST', body: payload });
      if (!res.text || !res.text.trim()) { if (!silent) toast('没有提取到可处理的文字；扫描件请先 OCR', 'error'); return false; }
      ed.aiText = res.text; ed.aiPrefillTried = true;
      if (!silent) toast(`已提取 ${res.chars} 个字符${res.original_chars > res.chars ? '（原文 ' + res.original_chars + ' 字，取前 ' + res.chars + ' 字以适配模型）' : ''}（${res.meta.source_label}）`, 'ok', 5200);
      return true;
    } catch (err) { if (!silent) fail(err); return false; }
  }
  async function maybePrefillAI() {
    if (ed.aiPrefillTried || ed.aiText || !state.doc) return;
    ed.aiPrefillTried = true;
    const ok = await extractAISource('doc', true);
    if (ok && state.tab === 'editorial' && ed.sub === 'ai') render();
  }
  async function runAI() {
    if (ed.aiRunning || !ed.aiDraft) return;
    if (ed.aiTask !== 'custom' && !ed.aiText.trim()) { toast('请先输入文字，或点击「提取当前 PDF / 电子书」', 'error'); return; }
    if (ed.aiTask === 'custom' && !ed.aiInstruction.trim()) { toast('请填写自定义指令', 'error'); return; }
    ed.aiRunning = true; ed.aiError = ''; render();
    try {
      await saveAI(true, false);
      const res = await api('/api/ai/chat', { method: 'POST', body: { task: ed.aiTask, text: ed.aiText, instruction: ed.aiInstruction, max_tokens: 1800 } });
      ed.aiOutput = res.content || ''; ed.aiMeta = res; ed.aiError = '';
    } catch (err) { ed.aiError = err.message || String(err); ed.aiOutput = ''; ed.aiMeta = null; }
    finally {
      ed.aiRunning = false;
      if (state.tab === 'editorial' && ed.sub === 'ai') {
        render();
        if (ed.aiOutput) requestAnimationFrame(() => { const out = document.querySelector('#edAiOutput'); const card = out && out.closest('.ed-output-card'); if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
      }
    }
  }

  // ── rendering ───────────────────────────────────────────────
  function topHTML() {
    return `<div class="ed-top">
      <div class="ed-top-copy"><div class="eyebrow">EDITORIAL INTELLIGENCE &nbsp;/&nbsp; 08</div><h1>把国标编校规则，放进每一份文稿。</h1><p>离线确定性规则负责「抓错」，本机或远程模型负责「润色与共创」；两者都在墨衡的独立编辑台里，原 PDF 与电子书不会被自动改写。</p></div>
      <div class="ed-subtabs" role="tablist" aria-label="编辑模块">
        <button type="button" class="ed-subtab ${ed.sub === 'review' ? 'active' : ''}" data-ed="sub" data-sub="review">${ico('scan', 15)} 审校规则 <span>253</span></button>
        <button type="button" class="ed-subtab ${ed.sub === 'ai' ? 'active' : ''}" data-ed="sub" data-sub="ai">${ico('spark', 15)} AI 智编 <i></i></button>
      </div>
    </div>`;
  }

  function sourceHTML() {
    const books = ebookList(); if (ed.ebookId && !books.some(b => b.id === ed.ebookId)) ed.ebookId = books[0] ? books[0].id : '';
    const curBook = currentEbook();
    const docBtn = `<button type="button" class="ed-src-pill ${ed.source === 'doc' ? 'active' : ''}" data-ed="source" data-source="doc" ${state.doc ? '' : 'disabled'}>${ico('file', 14)} 当前 PDF <small>${state.doc ? esc(state.doc.title) : '尚未打开'}</small></button>`;
    const ebBtn = `<button type="button" class="ed-src-pill ${ed.source === 'ebook' ? 'active' : ''}" data-ed="source" data-source="ebook" ${books.length ? '' : 'disabled'}>${ico('layers', 14)} 电子书 <small>${curBook ? esc(curBook.title) : '书架为空'}</small></button>`;
    const textBtn = `<button type="button" class="ed-src-pill ${ed.source === 'text' ? 'active' : ''}" data-ed="source" data-source="text">${ico('text', 14)} 粘贴文本</button>`;
    let select = '';
    if (ed.source === 'ebook' && books.length > 1) select = `<select id="edEbookSelect" class="ed-inline-select">${books.map(b => `<option value="${esc(b.id)}" ${b.id === ed.ebookId ? 'selected' : ''}>${esc(b.title)} · ${b.chapter_count || (b.chapters || []).length || 0} 章</option>`).join('')}</select>`;
    let field = '';
    if (ed.source === 'text') field = `<textarea id="edSourceText" class="ed-source-text" placeholder="粘贴需要审校的 Markdown / 纯文本 / 网页正文…&#10;&#10;例如：按装完成后，我们进行讨论图象识别…">${esc(ed.text)}</textarea>`;
    else {
      const what = ed.source === 'doc' ? (state.doc ? `${esc(state.doc.title)} · ${state.doc.page_count} 页 · 最新工作副本 v${state.doc.current_version}` : '请先打开 PDF') : (curBook ? `${esc(curBook.title)} · ${curBook.author || '未知作者'} · ${curBook.format || 'BOOK'} · ${curBook.chapter_count || (curBook.chapters || []).length || 0} 章` : '请先把电子书拖入书库');
      field = `<div class="ed-source-current">${ico(ed.source === 'doc' ? 'file' : 'layers', 20)}<div><b>${ed.source === 'doc' ? '当前 PDF 工作副本' : '本地书库电子书'}</b><span>${what}</span></div>${select}</div>`;
    }
    return `<section class="ed-card ed-source-card"><div class="ed-card-head"><div><span class="ed-kicker">SOURCE</span><h3>选择审校对象</h3><small>PDF 读取最新工作副本；MOBI / EPUB 等自动从本地书库取正文</small></div><button type="button" class="ed-btn primary" data-ed="run-review" ${ed.loading ? 'disabled' : ''}>${ed.loading ? '<span class="spinner tiny"></span> 正在审校…' : ico('scan', 15) + ' 开始审校'}</button></div><div class="ed-source-row">${docBtn}${ebBtn}${textBtn}</div>${field}</section>`;
  }

  function filteredRows() {
    if (!ed.review) return [];
    const q = ed.query.trim().toLowerCase();
    return (ed.review.rows || []).filter(r => (ed.filterLevel === 'all' || r.level === ed.filterLevel) && (ed.filterCat === 'all' || r.cat === ed.filterCat) && (!q || [r.id, r.title, r.hint, r.match, r.suggest, r.std, r.loc].join(' ').toLowerCase().includes(q)));
  }

  function issueHTML(r) {
    const context = esc(r.context || '').replace(/【/g, '<mark>').replace(/】/g, '</mark>');
    const suggest = r.suggest ? `<span class="ed-suggest">→ <b>${esc(r.suggest)}</b></span>` : '';
    const canJump = r.page || r.chapter;
    return `<article class="ed-issue lv-${esc(r.level)}" data-rule="${esc(r.id)}">
      <div class="ed-issue-side"><span class="ed-rule-lv ${esc(r.level)}">${esc(r.level_zh || LEVEL_LABEL[r.level] || r.level)}</span><span class="ed-rule-id">${esc(r.id)}</span><small>${esc(r.loc || '')}</small></div>
      <div class="ed-issue-main"><div class="ed-issue-head"><b>${esc(r.title)}</b>${suggest}${canJump ? `<button type="button" class="ed-jump" data-ed="issue-jump" data-page="${r.page || ''}" data-chapter="${r.chapter || ''}" data-id="${esc(r.id)}">定位原文 ${ico('arrowRight', 12)}</button>` : ''}</div>
        <div class="ed-context">${context}</div><p class="ed-hint">${esc(r.hint || '')}</p><div class="ed-issue-foot"><span>${esc(r.cat_zh || '')}</span><span>${esc(r.std || '')}</span>${r.fixable ? '<span class="ed-fixable">可安全修订</span>' : ''}</div></div>
    </article>`;
  }

  function reviewResultsHTML() {
    if (ed.loading) return `<div class="ed-card ed-state-card"><span class="spinner"></span><b>正在逐块扫描文稿…</b><small>253 条 tpl 规则 + 5 条文档体例检查，本地离线计算</small></div>`;
    if (ed.error) return `<div class="ed-card ed-state-card error">${ico('info', 22)}<b>审校未完成</b><small>${esc(ed.error)}</small><button type="button" class="ed-btn small" data-ed="run-review">重试</button></div>`;
    if (!ed.review) return `<div class="ed-card ed-state-card"><div class="ed-empty-ico">${ico('scan', 28)}</div><b>选好对象，点「开始审校」</b><small>会按标点、数字、量和单位、参考文献、中英混排、用字用词、术语、结构体例等 10 类规则生成问题清单与差错折算。</small></div>`;
    const r = ed.review, rows = filteredRows();
    const cats = (r.categories || []).map(c => `<button type="button" class="ed-chip ${ed.filterCat === c.id ? 'active' : ''}" data-ed="filter-cat" data-cat="${esc(c.id)}">${esc(c.zh)} <b>${c.count || 0}</b></button>`).join('');
    const levels = [['all', '全部', r.issues], ['error', '差错', r.by_level.error], ['warn', '疑误', r.by_level.warn], ['info', '提示', r.by_level.info]].map(([k, n, c]) => `<button type="button" class="ed-chip lv-chip ${k} ${ed.filterLevel === k ? 'active' : ''}" data-ed="filter-level" data-level="${k}">${n} <b>${c || 0}</b></button>`).join('');
    return `<section class="ed-kpis">
      <div class="ed-kpi"><small>发现问题</small><b>${r.issues}</b><span>${esc(r.source_label)} · ${esc(r.title)}</span></div>
      <div class="ed-kpi error"><small>差错 · 必改</small><b>${r.by_level.error}</b><span>确定性规则命中</span></div>
      <div class="ed-kpi warn"><small>疑误 · 宜核</small><b>${r.by_level.warn}</b><span>建议结合语境核实</span></div>
      <div class="ed-kpi info"><small>提示 · 参考</small><b>${r.by_level.info}</b><span>规范与体例提示</span></div>
      <div class="ed-kpi score"><small>差错折算 / 结论</small><b>${r.score}</b><span>${esc(r.verdict)} · ${esc(r.error_rate_text)}</span></div>
    </section>
    <section class="ed-card ed-result-card"><div class="ed-result-head"><div><span class="ed-kicker">REVIEW REPORT</span><h3>${r.issues ? `发现 ${r.issues} 处需要留意的字句` : '这一稿没有命中规则问题'}</h3><small>${esc(r.summary)}</small></div><span class="ed-verdict ${r.verdict === '合格' ? 'ok' : r.verdict === '不合格' ? 'warn' : 'bad'}">${esc(r.verdict)}</span></div>
      <div class="ed-filters"><div class="ed-chip-row">${levels}</div><div class="ed-chip-row">${cats.replace('class="ed-chip ', 'class="ed-chip cat ').replace('class="ed-chip active', 'class="ed-chip cat active')}</div><div class="ed-search-box">${ico('scan', 14)}<input id="edFilterQuery" value="${esc(ed.query)}" placeholder="在结果中筛选：规则、原文、依据…" autocomplete="off"><span class="ed-shown">${rows.length} / ${r.rows_total}</span></div></div>
      <div class="ed-issues">${rows.length ? rows.slice(0, 260).map(issueHTML).join('') : `<div class="ed-empty">${ico('check', 22)}<b>当前筛选下没有问题</b><small>调整级别、类别或清空筛选关键词。</small></div>`}</div>
      ${rows.length > 260 ? `<div class="ed-list-more">当前显示前 260 条，另有 ${rows.length - 260} 条；可缩小类别、级别或筛选关键词，报告文件包含全部 ${r.issues} 条。</div>` : ''}
      <div class="ed-result-foot">${ico('info', 13)} 规则引擎耗时 ${r.elapsed_ms} ms · ${r.rule_runtime.catalog} 条 tpl 规则（${r.rule_runtime.regex} 正则 + ${r.rule_runtime.function} 函数）+ ${r.rule_runtime.document_level} 条文档体例 · 字数估算 ${r.chars}</div>
    </section>`;
  }

  function reviewAsideHTML() {
    const r = ed.review;
    return `<aside class="ed-aside">
      <section class="ed-card ed-action-card"><div class="ed-card-head"><div><span class="ed-kicker">NEXT STEP</span><h3>审校之后</h3></div></div>
        <button type="button" class="ed-btn primary wide" data-ed="fix" ${r ? '' : 'disabled'}>${ico('wand', 15)} 生成安全修订稿</button>
        <div class="ed-btn-row"><button type="button" class="ed-btn small" data-ed="copy-summary" ${r ? '' : 'disabled'}>${ico('copy', 13)} 复制摘要</button><button type="button" class="ed-btn small" data-ed="save-report" ${r ? '' : 'disabled'}>${ico('save', 13)} 保存报告</button></div>
        ${ed.lastReport ? `<button type="button" class="ed-report-link" data-ed="reveal-report">${ico('folder', 13)} 打开刚保存的报告位置</button>` : ''}
        <p class="ed-side-note">安全修订稿与报告只写入导出目录，不覆盖当前 PDF 或电子书原稿。</p></section>
      <section class="ed-card ed-engine-card"><div class="ed-card-head"><div><span class="ed-kicker">OFFLINE RULE ENGINE</span><h3>规则库</h3></div><span class="pill ok">完整嵌入</span></div>
        <div class="ed-engine-nums"><div><b>253</b><small>tpl 规则</small></div><div><b>10</b><small>问题类别</small></div><div><b>9</b><small>标准 / 规范</small></div><div><b>+5</b><small>文档体例</small></div></div>
        <p class="ed-side-note">源自 edit-template-cli 0.3.0 的 tpl review rules：标点、数字、量和单位、参考文献、中英混排、用字用词、术语、结构体例、格式字符与表达优化。</p>
        <button type="button" class="ed-btn small wide" data-ed="show-rules">${ico('layers', 14)} 查看 253 条规则目录</button></section>
      <section class="ed-card ed-tip-card">${ico('shield', 16)}<div><b>确定性与判断力分开</b><small>规则负责可复现的字面检查；语义、事实、知识性疑点请进入 AI 智编或人工终审。AI 输出不会直接改写原稿。</small></div></section>
    </aside>`;
  }

  function taskHTML() {
    const tasks = (ed.aiStatus && ed.aiStatus.settings.tasks) || TASK_FALLBACK.map(([id, label]) => ({ id, label }));
    return tasks.map(t => `<button type="button" class="ed-task ${ed.aiTask === t.id ? 'active' : ''}" data-ed="ai-task" data-task="${esc(t.id)}">${esc(t.label)}</button>`).join('');
  }

  function aiConfigHTML() {
    if (!ed.aiDraft) return `<section class="ed-card ed-state-card"><span class="spinner"></span><b>正在读取模型设置…</b></section>`;
    const d = ed.aiDraft, st = ed.aiStatus && ed.aiStatus.settings;
    const seg = `<div class="ed-segment"><button type="button" class="${d.mode === 'local' ? 'active' : ''}" data-ed="ai-mode" data-mode="local">${ico('layers', 14)} 本机模型</button><button type="button" class="${d.mode === 'remote' ? 'active' : ''}" data-ed="ai-mode" data-mode="remote">${ico('path', 14)} 远程 API</button></div>`;
    let form = '';
    if (d.mode === 'local') {
      const endpoints = ed.aiScan || [];
      const online = endpoints.filter(x => x.online);
      const cur = localEndpoint();
      const models = localModels();
      const baseOptions = (online.length ? online : endpoints).map(x => `<option value="${esc(x.base_url)}" ${cur && x.base_url === cur.base_url ? 'selected' : ''}>${esc(x.name || x.base_url)} · ${x.online ? `${(x.models || []).length} 个模型` : '离线'}</option>`).join('');
      const modelOptions = models.map(m => `<option value="${esc(m.id)}" ${d.local.model === m.id ? 'selected' : ''}>${esc(m.id)}${m.state ? ' · ' + esc(m.state) : ''}${m.context_length ? ' · ' + Math.round(Number(m.context_length) / 1000) + 'k ctx' : ''}</option>`).join('');
      form = `<div class="ed-field"><label for="aiLocalBase">本机端点</label><select id="aiLocalBase" class="input">${baseOptions || '<option value="">尚未扫描</option>'}</select></div>
      <div class="ed-field"><label for="aiLocalModel">对话模型</label><select id="aiLocalModel" class="input">${modelOptions || '<option value="">尚未发现模型</option>'}</select></div>
      <div class="ed-ai-hint">${cur && cur.online ? `本机端点在线 · ${esc(cur.base_url)}${cur.latency_ms ? ' · ' + cur.latency_ms + ' ms' : ''}` : '正在探测 127.0.0.1 上的 Strata / Ollama / LM Studio；本机模型不会离开这台电脑。'}</div>
      <div class="ed-btn-row"><button type="button" class="ed-btn small" data-ed="ai-scan" ${ed.aiScanning ? 'disabled' : ''}>${ed.aiScanning ? '扫描中…' : ico('refresh', 13) + ' 扫描本机模型'}</button><button type="button" class="ed-btn small" data-ed="ai-save">${ico('save', 13)} 保存默认</button></div>`;
    } else {
      const presets = (ed.aiStatus && ed.aiStatus.settings.presets) || {};
      const presetOptions = Object.entries(presets).map(([id, p]) => `<option value="${esc(id)}" ${d.remote.preset === id ? 'selected' : ''}>${esc(p.label)}</option>`).join('');
      const hint = presets[d.remote.preset] && presets[d.remote.preset].hint || 'OpenAI 兼容接口，自动调用 /v1/chat/completions。';
      const keyPlaceholder = d.remote.has_key ? `已保存 ${d.remote.key_hint || ''}，留空保持不变` : '粘贴远程 API Key（只保存在本机）';
      form = `<div class="ed-field"><label for="aiRemotePreset">服务预设</label><select id="aiRemotePreset" class="input">${presetOptions}</select></div>
      <div class="ed-field"><label for="aiRemoteBase">API 地址 base_url</label><input id="aiRemoteBase" class="input mono" value="${esc(d.remote.base_url)}" placeholder="https://api.deepseek.com/v1" autocomplete="off"></div>
      <div class="ed-field"><label for="aiRemoteModel">模型名称</label><input id="aiRemoteModel" class="input mono" value="${esc(d.remote.model)}" placeholder="deepseek-chat / gpt-4o-mini" autocomplete="off"></div>
      <div class="ed-field"><label for="aiRemoteKey">API Key ${d.remote.has_key ? '<small>已保存 · 不会回显</small>' : ''}</label><input id="aiRemoteKey" type="password" class="input mono" value="" placeholder="${esc(keyPlaceholder)}" autocomplete="new-password"></div>
      <div class="ed-ai-hint">${esc(hint)}</div>
      <div class="ed-btn-row"><button type="button" class="ed-btn small" data-ed="ai-save">${ico('save', 13)} 保存默认</button><button type="button" class="ed-btn small" data-ed="ai-test">${ico('refresh', 13)} 测试连接</button></div>`;
    }
    const msg = ed.aiTestMsg ? `<div class="ed-test-msg ${ed.aiTestOk === true ? 'ok' : ed.aiTestOk === false ? 'bad' : ''}">${esc(ed.aiTestMsg)}</div>` : '';
    return `<section class="ed-card ed-config-card"><div class="ed-card-head"><div><span class="ed-kicker">MODEL ROUTER</span><h3>模型来源</h3><small>本机优先，远程按需；一次只调用一个模型</small></div></div>${seg}${form}${msg}</section>
      <section class="ed-card ed-tip-card">${ico('shield', 16)}<div><b>数据边界</b><small>本机模型调用 127.0.0.1，文稿不出本机；选择远程 API 时只发送当前输入框文字与指令，请自行确认敏感内容。API Key 只保存在本机设置，GET 接口与日志不会回显。</small></div></section>`;
  }

  function aiHTML() {
    if (!ed.aiLoaded) return `<div class="ed-ai-grid"><section class="ed-card ed-state-card"><span class="spinner"></span><b>正在读取模型设置…</b></section></div>${ed.aiError ? `<div class="ed-error-box">${esc(ed.aiError)}</div>` : ''}`;
    const cfg = ed.aiDraft || (ed.aiStatus && ed.aiStatus.settings) || {};
    const modeLabel = cfg.mode === 'remote' ? `远程 · ${(cfg.remote && cfg.remote.model) || '未选择模型'}` : `本机 · ${(cfg.local && cfg.local.model) || '未选择模型'}`;
    const output = ed.aiRunning ? `<div class="ed-output-loading"><span class="spinner"></span><b>模型正在思考与生成…</b><small>本机模型首次加载约需 10–60 秒，之后会快很多；请不要关闭窗口。</small></div>` : ed.aiError ? `<div class="ed-error-box">${ico('info', 17)}<div><b>模型调用未成功</b><span>${esc(ed.aiError)}</span></div></div>` : ed.aiOutput ? `<div class="ed-output-head"><span>${ico('spark', 15)} ${esc((ed.aiMeta && ed.aiMeta.model) || '模型输出')} <small>${ed.aiMeta ? `${ed.aiMeta.provider === 'local' ? '本机' : '远程'} · ${(ed.aiMeta.elapsed_ms / 1000).toFixed(1)} 秒` : ''}</small></span><button type="button" class="ed-btn small" data-ed="ai-copy">${ico('copy', 13)} 复制输出</button></div><pre class="ed-ai-output" id="edAiOutput">${esc(ed.aiOutput)}</pre>` : `<div class="ed-empty ed-output-empty">${ico('spark', 28)}<b>润色、摘要、审读或续写，都会显示在这里</b><small>先在左侧放入文稿并选择任务，再点击「调用模型」。输出不会自动写回原稿，由你确认后复制使用。</small></div>`;
    return `<div class="ed-ai-grid">
      <div class="ed-main">
        <section class="ed-card ed-ai-editor"><div class="ed-card-head"><div><span class="ed-kicker">MANUSCRIPT</span><h3>给模型一段文稿</h3><small>可以直接提取当前 PDF / 电子书正文，也可以粘贴或直接输入</small></div><div class="ed-mini-actions"><button type="button" class="ed-btn xs" data-ed="ai-extract-doc" ${state.doc ? '' : 'disabled'}>${ico('file', 12)} 当前 PDF</button><button type="button" class="ed-btn xs" data-ed="ai-extract-ebook" ${ebookList().length ? '' : 'disabled'}>${ico('layers', 12)} 电子书</button><button type="button" class="ed-btn xs" data-ed="ai-clear">清空</button></div></div>
          <textarea id="aiInput" class="ed-ai-input" placeholder="输入或粘贴要处理的文字；也可以从上方提取当前文档正文（最多发送前 16000 字，避免超出模型上下文）…" spellcheck="false">${esc(ed.aiText)}</textarea>
          <div class="ed-ai-count"><span id="aiCharCount">${ed.aiText.length} 字</span><span>· 当前配置：${esc(modeLabel)}</span></div>
          <div class="ed-task-label">选择任务</div><div class="ed-task-row">${taskHTML()}</div>
          <label class="ed-task-label" for="aiInstruction">补充要求 / 自定义指令 <small>可选；自定义指令任务必填</small></label>
          <textarea id="aiInstruction" class="ed-instruction" placeholder="例如：保留原有引文和数字，把语言改得更简洁、正式；或直接写自定义任务…" spellcheck="false">${esc(ed.aiInstruction)}</textarea>
          <div class="ed-ai-run-row"><button type="button" class="ed-btn primary" data-ed="ai-run" ${ed.aiRunning ? 'disabled' : ''}>${ed.aiRunning ? '<span class="spinner tiny"></span> 正在调用模型…' : ico('spark', 16) + ' 调用模型'}</button><span class="ed-ai-hint inline">本机首次加载较慢；远程接口需要先在右侧配置 Key 并测试连接。</span></div></section>
        <section class="ed-card ed-output-card"><div class="ed-card-head"><div><span class="ed-kicker">MODEL OUTPUT</span><h3>智编结果</h3></div></div>${output}</section>
      </div>
      <aside class="ed-aside">${aiConfigHTML()}</aside>
    </div>`;
  }

  function render() {
    const el = $e('#view-editorial'); if (!el) return;
    ensureEbooks(); normalizeSource();
    const pageControls = $e('#pageControls'); if (pageControls) pageControls.innerHTML = '';
    el.innerHTML = `<div class="ed-wrap">${topHTML()}${ed.sub === 'review' ? `<div class="ed-grid"><div class="ed-main">${sourceHTML()}${reviewResultsHTML()}</div>${reviewAsideHTML()}</div>` : aiHTML()}</div>`;
    const st = $e('#statusText'), sd = $e('#statusDoc');
    if (st) st.textContent = ed.sub === 'ai' ? 'AI 智编 · 本机模型 / 远程 API 按需路由 · 输出不会自动写回原稿' : '编辑审校离线规则引擎就绪 · 253 条 tpl 规则 + 5 条文档体例检查 · 数据留在本机';
    if (sd) sd.innerHTML = ed.sub === 'ai' ? `<b>智编</b> <span class="muted">· ${esc(ed.aiText.length)} 字在输入框</span>` : ed.review ? `<b>${esc(ed.review.title)}</b> <span class="muted">· ${ed.review.issues} 处 · ${esc(ed.review.verdict)}</span>` : '<b>编辑审校</b> <span class="muted">· 等待选择审校对象</span>';
    if (ed.sub === 'review' && !ed.review && !ed.loading && !ed.error && !ed.autoStarted && (ed.source === 'doc' ? state.doc : ed.source === 'ebook' ? !!currentEbook() : false)) {
      ed.autoStarted = true; setTimeout(() => { if (state.tab === 'editorial' && ed.sub === 'review' && !ed.review && !ed.loading && !ed.error) runReview(); }, 80);
    }
    if (ed.sub === 'ai') {
      if (!ed.aiLoaded) loadAI();
      else if (!ed.aiScan && !ed.aiScanning) setTimeout(() => scanAI(true), 20);
      if (ed.aiLoaded) setTimeout(maybePrefillAI, 0);
    }
  }

  function setSub(sub) {
    if (!['review', 'ai'].includes(sub)) return;
    ed.sub = sub; render();
    if (sub === 'ai') { if (!ed.aiLoaded) loadAI(); else if (!ed.aiScan && !ed.aiScanning) scanAI(true); }
    if (sub === 'review' && ed.source === 'doc' && !ed.review && !ed.loading) { ed.autoStarted = false; render(); }
  }

  // ── events ───────────────────────────────────────────────────
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-ed]'); if (!t || t.disabled) return;
    const act = t.dataset.ed;
    try {
      if (act === 'sub') { setSub(t.dataset.sub); }
      else if (act === 'source') { switchSource(t.dataset.source); }
      else if (act === 'run-review') { await runReview(); }
      else if (act === 'filter-level') { ed.filterLevel = t.dataset.level || 'all'; render(); }
      else if (act === 'filter-cat') { ed.filterCat = t.dataset.cat || 'all'; render(); }
      else if (act === 'fix') { await fixCurrent(); }
      else if (act === 'copy-summary') { await copySummary(); }
      else if (act === 'save-report') { await saveReport(); }
      else if (act === 'reveal-report') { if (ed.lastReport) await revealPath(ed.lastReport); }
      else if (act === 'copy-fix') { if (ed.lastFix && ed.lastFix.fixed_text) { await copyText(ed.lastFix.fixed_text, '安全修订稿'); } }
      else if (act === 'show-rules') { await showRules(); }
      else if (act === 'issue-jump') {
        const page = Number(t.dataset.page || 0), chapter = Number(t.dataset.chapter || 0), rid = t.dataset.id;
        const row = ed.review && ed.review.source && ed.review.source.source_kind;
        if (page) { if (!state.doc) { toast('当前 PDF 会话已变化，请重新审校', 'error'); return; } switchTab('read'); goToPage(page - 1); toast(`已定位到第 ${page} 页对应位置（${rid || '问题'}）`, 'ok', 2600); }
        else if (chapter) { const b = currentEbook(); if (b && window.MohExt) { switchTab('ebooks'); await MohExt.openBook(b.id); await MohExt.loadChapter(chapter - 1); } }
      }
      else if (act === 'ai-mode') {
        if (ed.aiDraft) {
          ed.aiDraft.mode = t.dataset.mode === 'remote' ? 'remote' : 'local';
          if (ed.aiDraft.mode === 'remote' && !ed.aiDraft.remote.base_url) {
            const presets = ed.aiStatus && ed.aiStatus.settings && ed.aiStatus.settings.presets || {};
            const p = presets[ed.aiDraft.remote.preset || 'deepseek'];
            if (p) { ed.aiDraft.remote.base_url = p.base_url || ''; ed.aiDraft.remote.model = p.model || ''; }
          }
          ed.aiTestMsg = ''; ed.aiTestOk = null; render();
        }
      }
      else if (act === 'ai-scan') { await scanAI(false); }
      else if (act === 'ai-save') { await saveAI(false, true); }
      else if (act === 'ai-test') { await testAI(); }
      else if (act === 'ai-task') { ed.aiTask = t.dataset.task || 'polish'; render(); }
      else if (act === 'ai-extract-doc') { if (await extractAISource('doc')) render(); }
      else if (act === 'ai-extract-ebook') { if (await extractAISource('ebook')) render(); }
      else if (act === 'ai-clear') { ed.aiText = ''; ed.aiOutput = ''; ed.aiMeta = null; ed.aiError = ''; render(); }
      else if (act === 'ai-run') { await runAI(); }
      else if (act === 'ai-copy') { if (ed.aiOutput) await copyText(ed.aiOutput, '模型输出'); }
    } catch (err) { fail(err); }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'edSourceText') ed.text = t.value;
    else if (t.id === 'edFilterQuery') { ed.query = t.value; const cur = $e('#edFilterQuery'); const pos = cur ? cur.selectionStart : null; render(); const nxt = $e('#edFilterQuery'); if (nxt) { nxt.focus(); if (pos !== null) { try { nxt.setSelectionRange(pos, pos); } catch (_) {} } } }
    else if (t.id === 'edRuleSearch') { paintRuleList(t.value); }
    else if (t.id === 'aiInput') { ed.aiText = t.value; ed.aiPrefillTried = true; const c = $e('#aiCharCount'); if (c) c.textContent = t.value.length + ' 字'; }
    else if (t.id === 'aiInstruction') ed.aiInstruction = t.value;
    else if (ed.aiDraft && t.id === 'aiRemoteBase') ed.aiDraft.remote.base_url = t.value;
    else if (ed.aiDraft && t.id === 'aiRemoteModel') ed.aiDraft.remote.model = t.value;
    else if (ed.aiDraft && t.id === 'aiRemoteKey') ed.aiDraft.remote.api_key = t.value;
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'edEbookSelect') { ed.ebookId = t.value; ed.review = null; ed.autoStarted = false; render(); setTimeout(() => { if (state.tab === 'editorial' && ed.sub === 'review' && ed.source === 'ebook' && !ed.review && !ed.loading) runReview(); }, 50); }
    else if (t.id === 'aiLocalBase' && ed.aiDraft) {
      ed.aiDraft.local.base_url = t.value; const models = localModels();
      if (!models.some(m => m.id === ed.aiDraft.local.model)) ed.aiDraft.local.model = window.MohAI_pickModel(models);
      render();
    } else if (t.id === 'aiLocalModel' && ed.aiDraft) { ed.aiDraft.local.model = t.value; if (state.tab === 'editorial') render(); }
    else if (t.id === 'aiRemotePreset' && ed.aiDraft) {
      const preset = String(t.value || 'custom'); ed.aiDraft.remote.preset = preset;
      const p = (ed.aiStatus && ed.aiStatus.settings.presets && ed.aiStatus.settings.presets[preset]) || null;
      if (p) { ed.aiDraft.remote.base_url = p.base_url || ''; ed.aiDraft.remote.model = p.model || ''; }
      ed.aiTestMsg = ''; ed.aiTestOk = null; render();
    }
  });

  function status() {
    if (state.tab !== 'editorial') return;
    const pageControls = $e('#pageControls'); if (pageControls) pageControls.innerHTML = '';
    const st = $e('#statusText'), sd = $e('#statusDoc');
    if (ed.sub === 'ai') { if (st) st.textContent = 'AI 智编 · 本机模型 / 远程 API 按需路由 · 输出不会自动写回原稿'; if (sd) sd.innerHTML = `<b>智编</b> <span class="muted">· ${ed.aiText.length} 字在输入框</span>`; }
    else { if (st) st.textContent = '编辑审校离线规则引擎就绪 · 253 条 tpl 规则 + 5 条文档体例检查 · 数据留在本机'; if (sd) sd.innerHTML = ed.review ? `<b>${esc(ed.review.title)}</b> <span class="muted">· ${ed.review.issues} 处 · ${esc(ed.review.verdict)}</span>` : '<b>编辑审校</b> <span class="muted">· 等待选择审校对象</span>'; }
  }

  window.MohEditorial = {
    render, status, setMode: setSub,
    _state: ed,
    review: runReview,
    async resetForTests() { ed.review = null; ed.autoStarted = false; ed.error = ''; ed.loading = false; ed.text = ''; ed.source = state.doc ? 'doc' : 'text'; ed.sub = 'review'; render(); },
  };
})();
